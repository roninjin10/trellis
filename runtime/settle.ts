import { existsSync } from "node:fs";
import { claimSchema, type Claim } from "../kit/schemas";

export type Settlement =
  | { status: "settled"; score: number; claim: Claim; mismatches: string[] }
  | { status: "runtime_failed"; exitReason: "invalid_return"; score: 0; mismatches: string[] };

/**
 * Verifies one piece of cited evidence, by kind.
 *
 * `existsSync` on every locator contradicted the schema, which admits
 * `command`/`test`/`output` evidence whose locator is a command line, not a
 * path. That rejected honest claims (a worker citing the command it ran) while
 * proving nothing extra about file evidence.
 *
 * A command is only real if a deterministic gate in the same child run actually
 * executed it and passed, so a worker cannot make a claim true by naming a
 * command it never ran. Matching is on the normalized command text.
 */
export function evidenceIsReal(
  evidence: { kind: string; locator: string },
  corroborated: { commands?: ReadonlySet<string>; nodeIds?: ReadonlySet<string> } = {},
): boolean {
  const locator = evidence.locator.trim();
  // `out:<nodeId>` cites the worker's own recorded output for a node in its run.
  // This used to be accepted for ANY string, which made it a free pass; the node
  // must actually exist and have finished in that run.
  if (locator.startsWith("out:") || locator.startsWith("run:")) {
    const nodeId = locator.slice(locator.indexOf(":") + 1).trim();
    return nodeId.length > 0 && (corroborated.nodeIds?.has(nodeId) ?? false);
  }
  if (evidence.kind === "command" || evidence.kind === "test") {
    return corroborated.commands?.has(normalizeCommand(locator)) ?? false;
  }
  return existsSync(locator);
}

/** Gate commands and cited command locators are compared with whitespace and a `terminal:` prefix normalized away. */
export function normalizeCommand(command: string): string {
  return command
    .replace(/^terminal:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function defaultEvidenceExists(locator: string): boolean {
  if (locator.startsWith("out:") || locator.startsWith("run:")) return true;
  return existsSync(locator);
}

/** Bind a child seat's terminal claim to the exact acceptance IDs; every verdict must cite real evidence. */
export function bindClaimToAcceptance(
  acceptanceIds: readonly string[],
  rawClaim: unknown,
  opts: {
    corroboratedCommands?: ReadonlySet<string>;
    corroboratedNodeIds?: ReadonlySet<string>;
    evidenceIsReal?: (evidence: { kind: string; locator: string }) => boolean;
  } = {},
): Settlement {
  const corroborated = { commands: opts.corroboratedCommands ?? new Set<string>(), nodeIds: opts.corroboratedNodeIds ?? new Set<string>() };
  const isReal = opts.evidenceIsReal ?? ((evidence: { kind: string; locator: string }) => evidenceIsReal(evidence, corroborated));
  const parsed = claimSchema.safeParse(rawClaim);
  if (!parsed.success) {
    return { status: "runtime_failed", exitReason: "invalid_return", score: 0, mismatches: [`claim failed schema: ${parsed.error.issues[0]?.message ?? "invalid"}`] };
  }
  const claim = parsed.data;
  const mismatches: string[] = [];
  const evidenceById = new Map(claim.evidence.map((item) => [item.id, item]));
  const claimedIds = new Set<string>();
  for (const verdict of claim.acceptance) {
    if (claimedIds.has(verdict.criterionId)) mismatches.push(`duplicate criterion "${verdict.criterionId}"`);
    claimedIds.add(verdict.criterionId);
    if (!acceptanceIds.includes(verdict.criterionId)) {
      mismatches.push(`unknown criterion "${verdict.criterionId}"`);
      continue;
    }
    if (verdict.status === "unknown") continue;
    const citations = verdict.evidenceIds.map((id) => evidenceById.get(id));
    if (citations.length === 0) {
      mismatches.push(`criterion "${verdict.criterionId}" is ${verdict.status} with no evidence`);
      continue;
    }
    for (const [index, item] of citations.entries()) {
      if (!item) mismatches.push(`criterion "${verdict.criterionId}" cites missing evidence "${verdict.evidenceIds[index]}"`);
      else if (!isReal(item)) mismatches.push(`criterion "${verdict.criterionId}" cites unverifiable ${item.kind} evidence "${item.locator}"`);
    }
  }
  for (const id of acceptanceIds) {
    if (!claimedIds.has(id)) mismatches.push(`acceptance criterion "${id}" was never claimed`);
  }
  if (mismatches.length > 0) return { status: "runtime_failed", exitReason: "invalid_return", score: 0, mismatches };
  const passed = claim.acceptance.filter((verdict) => verdict.status === "passed").length;
  const score = acceptanceIds.length === 0 ? (claim.status === "complete" ? 1 : 0) : passed / acceptanceIds.length;
  return { status: "settled", score, claim, mismatches };
}
