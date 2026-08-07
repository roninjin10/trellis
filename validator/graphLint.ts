import { LIMITS, type TrellisNodeMeta } from "../kit/contract";
import { delegateSeat, type AuthorRole } from "../kit/seats";

export type GraphDiagnostic = { stage: "lint"; code: string; message: string };

export type ExtractedTask = {
  nodeId: string;
  kind: string | null;
  hasAgent: boolean;
  meta: TrellisNodeMeta | null;
  promptLength: number;
};

export type ExtractedGraph = { role: AuthorRole | null; tasks: ExtractedTask[] };

/** Structural lint over the statically extracted task graph: kit-only nodes, ladder/lane direction, fuel, bounded sizes. */
export function lintGraph(graph: ExtractedGraph, opts: { role: AuthorRole; fuelGrant: number }): GraphDiagnostic[] {
  const diagnostics: GraphDiagnostic[] = [];
  if (graph.role && graph.role !== opts.role) {
    diagnostics.push({ stage: "lint", code: "wrong_level_role", message: `workflow declares role "${graph.role}" but this level requires "${opts.role}"` });
  }
  let childFuel = 0;
  for (const task of graph.tasks) {
    const meta = task.meta;
    if (!meta) {
      diagnostics.push({ stage: "lint", code: "non_kit_task", message: `task "${task.nodeId}" was not compiled by trellis/kit` });
      continue;
    }
    if (meta.kind === "delegate-author" || meta.kind === "delegate-worker") {
      const expected = delegateSeat(opts.role, meta.taskClass);
      if (!expected) {
        diagnostics.push({
          stage: "lint",
          code: "invalid_lane_route",
          message: `delegate "${meta.id}" has taskClass "${meta.taskClass}" with no lane at author level "${opts.role}"; visual work routes at fable/opus`,
        });
      } else if (meta.seat !== expected) {
        diagnostics.push({
          stage: "lint",
          code: "ladder_direction",
          message: `delegate "${meta.id}" compiled seat "${meta.seat}" but "${opts.role}" must delegate to "${expected}"`,
        });
      }
      childFuel += meta.budget.fuel ?? 0;
      if (meta.goalLength > LIMITS.goalChars) {
        diagnostics.push({ stage: "lint", code: "oversized_prompt", message: `delegate "${meta.id}" goal exceeds ${LIMITS.goalChars} chars` });
      }
      if (meta.acceptance.length > LIMITS.acceptanceCount) {
        diagnostics.push({ stage: "lint", code: "oversized_prompt", message: `delegate "${meta.id}" has ${meta.acceptance.length} acceptance criteria (max ${LIMITS.acceptanceCount})` });
      }
      for (const criterion of meta.acceptance) {
        if (criterion.criterion.length > LIMITS.criterionChars) {
          diagnostics.push({ stage: "lint", code: "oversized_prompt", message: `delegate "${meta.id}" criterion "${criterion.id}" exceeds ${LIMITS.criterionChars} chars` });
        }
      }
    }
    if (meta.kind === "research" && meta.question.length > LIMITS.questionChars) {
      diagnostics.push({ stage: "lint", code: "oversized_prompt", message: `research "${meta.id}" question exceeds ${LIMITS.questionChars} chars` });
    }
    if (meta.kind === "gate" && meta.command.length > LIMITS.commandChars) {
      diagnostics.push({ stage: "lint", code: "oversized_prompt", message: `gate "${meta.id}" command exceeds ${LIMITS.commandChars} chars` });
    }
    if (task.promptLength > 16_000) {
      diagnostics.push({ stage: "lint", code: "oversized_prompt", message: `task "${task.nodeId}" prompt exceeds 16000 chars` });
    }
  }
  if (childFuel + 1 > opts.fuelGrant) {
    diagnostics.push({
      stage: "lint",
      code: "fuel_overrun",
      message: `delegates request ${childFuel} child author turns plus one parent continuation, exceeding the grant of ${opts.fuelGrant}`,
    });
  }
  return diagnostics;
}
