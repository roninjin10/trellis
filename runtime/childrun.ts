import { MONITOR_TERMINAL_STATUSES } from "smthrs";
import { claimSchema, type Claim } from "../kit/schemas";
import { normalizeCommand } from "./settle";

export const DEFAULT_SMITHERS_CLI = "bun /Users/williamcory/smithers/apps/cli/src/index.js";

export type CliExec = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

export function smithersCliCommand(): string[] {
  return (process.env.SMITHERS_CLI ?? DEFAULT_SMITHERS_CLI).split(/\s+/).filter(Boolean);
}

export const defaultCliExec: CliExec = async (args) => {
  const proc = Bun.spawn([...smithersCliCommand(), ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, stdout, stderr };
};

export type AdmissionHandle = { runId: string; scriptPath: string };

/** Launch an accepted script as a detached child run; returns the admission handle immediately. */
export async function launchChildRun(
  scriptPath: string,
  input: Record<string, unknown>,
  exec: CliExec = defaultCliExec,
): Promise<AdmissionHandle> {
  const result = await exec(["up", scriptPath, "-d", "--format", "json", "-i", JSON.stringify(input)]);
  if (result.code !== 0) throw new Error(`smithers up failed for ${scriptPath}: ${result.stderr || result.stdout}`.slice(0, 2_000));
  let runId: string | undefined;
  try {
    const parsed = JSON.parse(result.stdout);
    if (parsed && typeof parsed.runId === "string") runId = parsed.runId;
  } catch {
    runId = result.stdout.match(/runId["'\s:=]+([a-zA-Z0-9_-]+)/)?.[1];
  }
  if (!runId) throw new Error(`smithers up did not report a runId for ${scriptPath}: ${result.stdout.slice(0, 500)}`);
  return { runId, scriptPath };
}

export type RunTerminalState = { runId: string; status: string; data: unknown };

export async function pollRunTerminal(
  runId: string,
  opts: { exec?: CliExec; intervalMs?: number; wallMs?: number } = {},
): Promise<RunTerminalState> {
  const exec = opts.exec ?? defaultCliExec;
  const intervalMs = opts.intervalMs ?? 2_000;
  const deadline = Date.now() + (opts.wallMs ?? 30 * 60_000);
  for (;;) {
    const result = await exec(["inspect", runId, "--format", "json"]);
    if (result.code === 0) {
      try {
        const data = JSON.parse(result.stdout);
        const status = String(data?.status ?? data?.run?.status ?? "");
        if ((MONITOR_TERMINAL_STATUSES as readonly string[]).includes(status)) return { runId, status, data };
      } catch { /* re-poll */ }
    }
    if (Date.now() > deadline) return { runId, status: "poll_timeout", data: null };
    await Bun.sleep(intervalMs);
  }
}

/**
 * Fetches a finished child run's terminal claim.
 *
 * `inspect` carries run and node METADATA only (nodeId/state/attempt), never the
 * stored output rows, so searching its payload for a claim can never succeed —
 * it reported "child run produced no terminal claim" for every settled mission
 * and scored every level 0. The claim lives in a node's output row, which has to
 * be fetched per node with `output <runId> <nodeId> --json`.
 *
 * Nodes are searched newest-first because the claim-bearing seat is the last
 * agent node to finish; settlement and gate nodes carry no claim.
 */
export async function fetchChildClaim(
  runId: string,
  inspectPayload: unknown,
  exec: CliExec = defaultCliExec,
): Promise<Claim | null> {
  const nodes = (inspectPayload as { nodes?: { nodeId?: string; state?: string }[] } | null)?.nodes ?? [];
  const finished = nodes
    .filter((node) => node.state === "finished" && typeof node.nodeId === "string")
    .map((node) => String(node.nodeId))
    .filter((nodeId) => !nodeId.startsWith("gate-"));
  // A WORKER child run holds its claim directly on the seat node. An AUTHOR
  // child run has no claim of its own — its nodes are an author turn, an admit
  // and a settle — and the real claim is nested inside the settlement row of
  // its own delegate. Excluding `__settle` therefore made every author-over-
  // author settlement fail with "child run produced no terminal claim", so the
  // ladder could only ever score its bottom two rungs. Search direct rows
  // first, then fall back to settlement rows, where extractClaim's recursive
  // walk finds the nested claim.
  const candidates = [
    ...finished.filter((nodeId) => !nodeId.endsWith("__settle")).reverse(),
    ...finished.filter((nodeId) => nodeId.endsWith("__settle")).reverse(),
  ];
  for (const nodeId of candidates) {
    const result = await exec(["output", runId, nodeId, "--json"]);
    if (result.code !== 0) continue;
    try {
      const start = result.stdout.indexOf("{");
      if (start < 0) continue;
      const claim = extractClaim(JSON.parse(result.stdout.slice(start, result.stdout.lastIndexOf("}") + 1)));
      if (claim) return claim;
    } catch {
      // A node whose row is not JSON simply carries no claim.
    }
  }
  return null;
}

/**
 * Smithers output rows are DB-shaped: nested arrays and objects are stored as
 * JSON strings, so a claim arrives with `acceptance`/`evidence` as strings and
 * fails schema validation verbatim. Rehydrate those before parsing.
 */
function rehydrateRow(payload: Record<string, unknown>): Record<string, unknown> {
  const row = { ...payload };
  // `claim` matters as much as the leaf fields: a settlement row nests the whole
  // claim as a JSON string, so without rehydrating it the recursive search sees
  // a string and never descends — which is why an author-over-author settlement
  // found nothing even though the claim was right there.
  for (const key of ["acceptance", "evidence", "claim", "mismatches"]) {
    const value = row[key];
    if (typeof value !== "string") continue;
    try {
      row[key] = JSON.parse(value);
    } catch {
      // Leave a non-JSON string alone; the schema will reject it.
    }
  }
  return row;
}

/** Depth-bounded search of one output row for a terminal claim. */
export function extractClaim(payload: unknown, depth = 0): Claim | null {
  if (depth > 8 || payload === null || typeof payload !== "object") return null;
  const row = rehydrateRow(payload as Record<string, unknown>);
  const direct = claimSchema.safeParse(row);
  if (direct.success && direct.data.acceptance.length > 0) return direct.data;
  // Walk the REHYDRATED values: the original row still holds nested objects as
  // JSON strings, so recursing over it skips exactly the fields worth searching.
  for (const value of Object.values(row)) {
    if (value && typeof value === "object") {
      const found = extractClaim(value, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Collects the commands of gates that actually ran and PASSED in a child run.
 *
 * Settlement uses this to corroborate `command`/`test` evidence: a worker may
 * cite a command only if a deterministic gate in its own run executed that
 * command and exited 0, so naming a command is never sufficient by itself.
 */
export async function fetchPassedGateCommands(
  runId: string,
  inspectPayload: unknown,
  exec: CliExec = defaultCliExec,
): Promise<Set<string>> {
  const nodes = (inspectPayload as { nodes?: { nodeId?: string; state?: string }[] } | null)?.nodes ?? [];
  const passed = new Set<string>();
  for (const node of nodes) {
    const nodeId = String(node.nodeId ?? "");
    if (node.state !== "finished" || !nodeId.startsWith("gate-")) continue;
    const result = await exec(["output", runId, nodeId, "--json"]);
    if (result.code !== 0) continue;
    try {
      const start = result.stdout.indexOf("{");
      if (start < 0) continue;
      const row = JSON.parse(result.stdout.slice(start, result.stdout.lastIndexOf("}") + 1));
      if (row?.passed === true && typeof row.command === "string") passed.add(normalizeCommand(row.command));
    } catch {
      // A gate row that is not JSON corroborates nothing.
    }
  }
  return passed;
}

/** Node ids that finished in a run, used to verify `out:<nodeId>` self-citations. */
export function finishedNodeIds(inspectPayload: unknown): Set<string> {
  const nodes = (inspectPayload as { nodes?: { nodeId?: string; state?: string }[] } | null)?.nodes ?? [];
  return new Set(nodes.filter((node) => node.state === "finished" && node.nodeId).map((node) => String(node.nodeId)));
}
