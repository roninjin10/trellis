import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentLike } from "smthrs";
import { KIT_CONTRACT, LIMITS } from "../kit/contract";
import { authorReturnSchema, admissionSchema, type AdmissionRow, type AuthorReturn } from "../kit/schemas";
import { seatLane, seatSpec, type AuthorRole, type Seat } from "../kit/seats";
import type { MemoryMode } from "../memory/policy";
import { launchChildRun, pollRunTerminal, fetchChildClaim, fetchPassedGateCommands, finishedNodeIds, type AdmissionHandle, type CliExec } from "./childrun";
import { appendLedgerRow } from "./ledger";
import { bindClaimToAcceptance, type Settlement } from "./settle";
import { spendRepairTurn } from "./fuel";
import { validateScript, type Diagnostic, type ValidationResult } from "../validator/index";

export type Admission = AdmissionRow;

export type AdmitOptions = {
  missionId: string;
  role: AuthorRole;
  goal: string;
  memoryMode: MemoryMode;
  fuel: number;
  scriptsDir?: string;
  validate?: (scriptPath: string, fuelGrant: number) => Promise<ValidationResult>;
  repair?: (packet: string) => Promise<string | null>;
  launch?: (scriptPath: string, input: Record<string, unknown>) => Promise<AdmissionHandle>;
};

export function scriptPathFor(missionId: string, role: string, source: string, scriptsDir?: string): string {
  const hash = createHash("sha256").update(source).digest("hex").slice(0, 8);
  return join(scriptsDir ?? join("missions", missionId, "scripts"), `${role}-${hash}.tsx`);
}

/** Validate an authored script (one bounded repair turn), then launch it as a detached child run. */
export async function admitAuthoredScript(source: string, opts: AdmitOptions): Promise<Admission> {
  const validate = opts.validate ?? ((path: string, fuelGrant: number) => validateScript(path, { role: opts.role, fuelGrant }));
  const launch = opts.launch ?? ((path: string, input: Record<string, unknown>) => launchChildRun(path, input));
  let grant = opts.fuel;
  let candidate = source;
  let diagnostics: Diagnostic[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const scriptPath = scriptPathFor(opts.missionId, opts.role, candidate, opts.scriptsDir);
    mkdirSync(dirname(scriptPath), { recursive: true });
    writeFileSync(scriptPath, candidate);
    const result = await validate(scriptPath, grant);
    if (result.ok) {
      const input = {
        missionId: opts.missionId,
        goal: opts.goal,
        memoryMode: opts.memoryMode,
        fuel: grant,
        ...(opts.role !== "fable" ? { parentRunId: process.env.SMITHERS_RUN_ID } : {}),
      };
      const handle = await launch(scriptPath, input);
      return admissionSchema.parse({ admitted: true, childRunId: handle.runId, scriptPath: handle.scriptPath, fuelRemaining: grant });
    }
    diagnostics = result.diagnostics;
    if (attempt === 0 && opts.repair) {
      const spend = spendRepairTurn(grant);
      if (!spend.ok) return admissionSchema.parse({ admitted: false, exitReason: "fuel_exhausted", diagnostics });
      grant = spend.remaining;
      const repaired = await opts.repair(repairPacket(diagnostics, grant));
      if (repaired) {
        candidate = repaired;
        continue;
      }
    }
    break;
  }
  return admissionSchema.parse({ admitted: false, exitReason: "validation_failed", diagnostics });
}

export function repairPacket(diagnostics: readonly Diagnostic[], remainingFuel?: number): string {
  const packet = diagnostics.map((d) => `[${d.stage}/${d.code}] ${d.message}`).join("\n");
  // The repair turn itself costs fuel, so the grant is now SMALLER than the one
  // the rejected script was written against. Without stating the new number a
  // fuel_overrun is strictly harder to fix on retry than it was to cause.
  const fuelNote =
    remainingFuel === undefined
      ? ""
      : `\nYour grant is now ${remainingFuel} author turn(s) (the repair consumed one). The SUM of budget.fuel across all your <Delegate> nodes must be <= ${Math.max(0, remainingFuel - 1)}.`;
  return `The authored script was rejected. Fix it and return the corrected full script.\n${packet}${fuelNote}`.slice(
    0,
    LIMITS.repairPacketChars,
  );
}

function currentRunId(): string {
  return process.env.SMITHERS_RUN_ID ?? "unknown-run";
}

export async function settleWorkerSeat(opts: {
  claim: unknown;
  acceptanceIds: string[];
  missionId: string;
  seat: Seat;
  taskClass: string;
  nodeId: string;
  ledgerPath?: string;
}): Promise<Settlement> {
  const settlement = bindClaimToAcceptance(opts.acceptanceIds, opts.claim);
  appendLedgerRow(
    {
      runId: currentRunId(),
      missionId: opts.missionId,
      level: opts.seat,
      lane: seatLane(opts.seat),
      nodeId: opts.nodeId,
      taskClass: opts.taskClass,
      candidateId: "baseline",
      score: settlement.score,
      tokens: 0,
      wallMs: 0,
      exitReason: settlement.status === "settled" ? "settled" : (settlement.exitReason ?? "invalid_return"),
    },
    opts.ledgerPath,
  );
  return settlement;
}

export async function settleAuthorSeat(opts: {
  admission: unknown;
  acceptanceIds: string[];
  missionId: string;
  seat: Seat;
  taskClass: string;
  nodeId: string;
  wallMs?: number;
  exec?: CliExec;
  ledgerPath?: string;
}): Promise<Settlement & { childRunId: string }> {
  const admission = opts.admission as Admission | null | undefined;
  const fail = async (exitReason: string, runId: string): Promise<Settlement & { childRunId: string }> => {
    appendLedgerRow(
      {
        runId,
        missionId: opts.missionId,
        level: opts.seat,
        lane: seatLane(opts.seat),
        nodeId: opts.nodeId,
        taskClass: opts.taskClass,
        candidateId: "baseline",
        score: 0,
        tokens: 0,
        wallMs: 0,
        exitReason,
      },
      opts.ledgerPath,
    );
    return { status: "runtime_failed", exitReason: "invalid_return", score: 0, mismatches: [exitReason], childRunId: runId };
  };
  if (!admission || typeof admission !== "object" || !(admission as Admission).admitted) {
    return fail(`admission failed: ${(admission as { exitReason?: string } | null)?.exitReason ?? "no output"}`, currentRunId());
  }
  const handle = admission as { childRunId: string; scriptPath: string };
  const terminal = await pollRunTerminal(handle.childRunId, { exec: opts.exec, wallMs: opts.wallMs });
  if (terminal.status !== "finished") return fail(`child run ${terminal.status}`, handle.childRunId);
  const claim = await fetchChildClaim(handle.childRunId, terminal.data, opts.exec);
  if (!claim) return fail("child run produced no terminal claim", handle.childRunId);
  const corroboratedCommands = await fetchPassedGateCommands(handle.childRunId, terminal.data, opts.exec);
  const settlement = bindClaimToAcceptance(opts.acceptanceIds, claim, {
    corroboratedCommands,
    corroboratedNodeIds: finishedNodeIds(terminal.data),
  });
  appendLedgerRow(
    {
      runId: handle.childRunId,
      missionId: opts.missionId,
      level: opts.seat,
      lane: seatLane(opts.seat),
      nodeId: opts.nodeId,
      taskClass: opts.taskClass,
      candidateId: "baseline",
      score: settlement.score,
      tokens: 0,
      wallMs: 0,
      exitReason: settlement.status === "settled" ? "settled" : (settlement.exitReason ?? "invalid_return"),
    },
    opts.ledgerPath,
  );
  return { ...settlement, childRunId: handle.childRunId };
}

export function rootAuthorPrompt(opts: { mission: string; missionId: string; fuel: number }): string {
  return [
    `You are Fable, the mission planner of Trellis mission "${opts.missionId}". Decompose the mission into opus-level objectives with acceptance criteria, budgets, and gates. Never implement.`,
    `Mission: ${opts.mission}`,
    `Author-turn fuel grant: ${opts.fuel} (reserve one turn for your continuation; repair consumes one turn).`,
    KIT_CONTRACT,
    `Return JSON {"script": <full .tsx source of Ladder.script("fable", ...)>, "summary": <one line>}.`,
  ].join("\n\n").slice(0, 16_000);
}

/**
 * The root Fable turn runs before any workflow exists, so it is the one call
 * the engine cannot fail over for us and the chain has to be walked by hand.
 * Everywhere else a seat's chain is handed to a <Task> and the scheduler owns
 * rung selection and quota skipping.
 */
export async function generateWithChain(agent: AgentLike | AgentLike[], prompt: string): Promise<unknown> {
  const chain = Array.isArray(agent) ? agent : [agent];
  if (chain.length === 0) throw new Error("trellis: seat has no usable agent");
  const failures: string[] = [];
  for (const rung of chain) {
    try {
      return await rung.generate({ prompt });
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new Error(`trellis: every agent in the fable chain failed:\n${failures.join("\n").slice(0, 2_000)}`);
}

export function parseAuthorReturn(raw: unknown): AuthorReturn | null {
  // `agent.generate()` resolves to an AI-SDK result object, not a string: the
  // model's answer is under `.text` (mirrored in `.content[].text`). Parsing the
  // wrapper itself always failed the schema and reported "no parseable script"
  // even though the author had answered correctly.
  if (raw && typeof raw === "object") {
    const direct = authorReturnSchema.safeParse(raw);
    if (direct.success) return direct.data;
    const text = (raw as { text?: unknown; output?: unknown }).text ?? (raw as { output?: unknown }).output;
    if (typeof text === "string") return parseAuthorReturn(text);
    return null;
  }
  if (typeof raw !== "string") return null;
  const unfenced = raw.replace(/```(?:json|tsx?)?\s*([\s\S]*?)```/g, "$1").trim();
  for (const candidate of [unfenced, unfenced.match(/\{[\s\S]*"script"[\s\S]*\}/)?.[0]]) {
    if (!candidate) continue;
    try {
      const parsed = authorReturnSchema.safeParse(JSON.parse(candidate));
      if (parsed.success) return parsed.data;
    } catch {
      // try the next candidate shape
    }
  }
  return null;
}

export type MissionResult =
  | { ok: true; missionId: string; handle?: AdmissionHandle; scriptPath: string; validation?: ValidationResult }
  | { ok: false; missionId: string; exitReason: string; diagnostics: Diagnostic[] };

export async function runMission(opts: {
  mission: string;
  memoryMode?: MemoryMode;
  fuel?: number;
  dryRun?: boolean;
  agent?: AgentLike;
  missionId?: string;
}): Promise<MissionResult> {
  const memoryMode = opts.memoryMode ?? "recall";
  const fuel = opts.fuel ?? 8;
  const missionId = opts.missionId ?? `${opts.mission.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "mission"}-${Date.now().toString(36)}`;
  const agent = opts.agent ?? seatSpec("fable", missionId).agent;
  const ask = async (prompt: string) => parseAuthorReturn(await generateWithChain(agent, prompt));
  const authored = await ask(rootAuthorPrompt({ mission: opts.mission, missionId, fuel }));
  if (!authored) return { ok: false, missionId, exitReason: "invalid_return", diagnostics: [{ stage: "render", code: "no_script", message: "fable returned no parseable script" }] };
  if (opts.dryRun) {
    const scriptPath = scriptPathFor(missionId, "fable", authored.script);
    mkdirSync(join(scriptPath, ".."), { recursive: true });
    writeFileSync(scriptPath, authored.script);
    const validation = await validateScript(scriptPath, { role: "fable", fuelGrant: fuel });
    return validation.ok
      ? { ok: true, missionId, scriptPath, validation }
      : { ok: false, missionId, exitReason: "validation_failed", diagnostics: validation.diagnostics };
  }
  const admission = await admitAuthoredScript(authored.script, {
    missionId,
    role: "fable",
    goal: opts.mission,
    memoryMode,
    fuel,
    repair: async (packet) => (await ask(`${rootAuthorPrompt({ mission: opts.mission, missionId, fuel })}\n\n${packet}`))?.script ?? null,
  });
  if (!admission.admitted) return { ok: false, missionId, exitReason: admission.exitReason, diagnostics: admission.diagnostics };
  return { ok: true, missionId, handle: { runId: admission.childRunId, scriptPath: admission.scriptPath }, scriptPath: admission.scriptPath };
}
