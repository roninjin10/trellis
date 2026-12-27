import { KIT_CONTRACT, LIMITS } from "./contract";
import type { AcceptanceCriterion, Budget, ResearchSource } from "./schemas";
import type { Seat } from "./seats";

const acceptanceText = (acceptance: readonly AcceptanceCriterion[]) =>
  acceptance.map((item) => `  - ${item.id}: ${item.criterion}`).join("\n");

/** Spells out the fuel arithmetic in the author's real numbers. */
export function fuelBudgetText(fuel: number | undefined): string {
  const grant = fuel ?? 1;
  const spendable = Math.max(0, grant - 1);
  return `FUEL: your grant is ${grant} author turn(s). Reserve exactly 1 for your own continuation/repair, so the SUM of budget.fuel across ALL your <Delegate> nodes must be <= ${spendable}.${
    spendable === 0
      ? " That is 0: you may not delegate to another author level at this grant, so delegate to a worker (no author fuel) or return a script whose work fits one level down."
      : ` With one delegate, set budget={{ fuel: ${spendable} }} or less.`
  } Exceeding this is rejected as fuel_overrun.`;
}

const budgetText = (budget: Budget) =>
  [`tokens=${budget.tokens ?? "unbounded"}`, `wallMs=${budget.wallMs ?? "unbounded"}`, `fuel=${budget.fuel ?? "none"}`].join(" ");

export function authorSeatPrompt(opts: {
  seat: Seat;
  missionId: string;
  goal: string;
  acceptance: readonly AcceptanceCriterion[];
  budget: Budget;
  childRole: string;
}): string {
  return [
    `You are the ${opts.seat} seat of Trellis mission "${opts.missionId}". Author exactly one script delegating one level down to ${opts.childRole}.`,
    `Goal: ${opts.goal}`,
    `Acceptance:\n${acceptanceText(opts.acceptance)}`,
    `Budget: ${budgetText(opts.budget)}`,
    // The contract states the fuel rule abstractly and authors got it wrong by
    // handing their whole grant to a child, leaving nothing for their own
    // continuation. Do the arithmetic for them, in their actual numbers.
    fuelBudgetText(opts.budget.fuel),
    KIT_CONTRACT,
    `Return JSON {"script": <full .tsx source>, "summary": <one line>}. The script is validated, repaired at most once, then launched as a detached child run.`,
  ].join("\n\n").slice(0, 16_000);
}

/** Where a run captures citable command output. Child runs share a mission, so pass runId to keep them apart. */
export function evidenceDirFor(missionId: string, runId?: string): string {
  return `missions/${missionId}/evidence${runId ? `/${runId}` : ""}`;
}

/** The durable capture path written for a deterministic <Gate>. */
export function evidenceFileFor(missionId: string, evidenceId: string, runId?: string): string {
  return `${evidenceDirFor(missionId, runId)}/${evidenceId}.txt`;
}

export function workerSeatPrompt(opts: {
  seat: Seat;
  missionId: string;
  runId?: string;
  goal: string;
  acceptance: readonly AcceptanceCriterion[];
  budget: Budget;
}): string {
  const dir = evidenceDirFor(opts.missionId, opts.runId);
  return [
    `You are the ${opts.seat} seat of Trellis mission "${opts.missionId}" — the sole implementer for this goal.`,
    `Goal: ${opts.goal}`,
    `Acceptance:\n${acceptanceText(opts.acceptance)}`,
    `Budget: ${budgetText(opts.budget)}`,
    `Return JSON {"status": "complete"|"blocked", "summary", "acceptance": [{"criterionId", "status": "passed"|"failed"|"unknown", "evidenceIds", "explanation"}], "evidence": [{"id", "kind": "file"|"output"|"command"|"test"|"artifact", "locator", "summary"}]}.`,
    // Settlement verifies every locator mechanically. Workers used to invent
    // plausible prose locators ("terminal: bun cli.ts --version; status capture")
    // that nothing could check, so honest work was rejected. Give them a real
    // place to put proof and require them to point at it.
    [
      `EVIDENCE IS MACHINE-VERIFIED, NOT READ. Before you report, CAPTURE the proof for each criterion:`,
      `  mkdir -p ${dir}`,
      `  <command> > ${dir}/<evidence-id>.txt 2>&1; echo "exit=$?" >> ${dir}/<evidence-id>.txt`,
      `Then cite {"id": "<evidence-id>", "kind": "file", "locator": "${dir}/<evidence-id>.txt"}.`,
      `Every <Gate id="X" /> also captures its combined terminal output automatically at ${dir}/X.txt; cite that exact path when the gate is your proof. The gate result includes the same path for auditability.`,
      `A file/artifact locator must be a workspace-relative path that EXISTS when you finish. A command/test locator must be the EXACT command string of a <Gate> in this workflow, character for character, no prose and no "terminal:" prefix; it counts only because that gate ran and exited 0.`,
      `Prose descriptions of what you ran are rejected. Every passed or failed criterion needs at least one citation that survives this check, or your claim fails no matter how good the work is. Capture the output as you go, not from memory.`,
    ].join("\n"),
  ].join("\n\n").slice(0, 16_000);
}

export function researchPrompt(opts: { missionId: string; question: string; sources: readonly ResearchSource[] }): string {
  return [
    `You are the luna research seat of Trellis mission "${opts.missionId}" — read-only.`,
    `Question: ${opts.question}`,
    `Allowed sources: ${opts.sources.join(", ")}.`,
    `Return JSON {"answer": <=${LIMITS.questionChars * 2} chars, "sources": [{"locator", "note"}]} citing every claim.`,
  ].join("\n\n").slice(0, 8_000);
}
