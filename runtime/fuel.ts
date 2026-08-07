import { partitionDelegationV2AuthorFuel } from "smthrs";

export const REPAIR_TURN_COST = 1;

export type FuelSplit = { parentTurns: number; childTurns: Record<string, number>; allocatedTurns: number };

export type FuelOutcome = { ok: true; split: FuelSplit } | { ok: false; exitReason: "fuel_exhausted"; needed: number; remaining: number };

/** Split one subtree's remaining author-turn fuel immutably across accepted child scripts. Unused child fuel is never reclaimed. */
export function splitAuthorFuel(grant: number, childIds: readonly string[]): FuelOutcome {
  const needed = new Set(childIds).size + 1;
  if (!Number.isSafeInteger(grant) || grant < needed) return { ok: false, exitReason: "fuel_exhausted", needed, remaining: Math.max(0, grant) };
  const split = partitionDelegationV2AuthorFuel({ nestedLogicalIds: childIds, remainingTurns: grant, parentCapacity: grant });
  return { ok: true, split };
}

/** A semantic-repair turn consumes one author turn; exhaustion is a typed terminal outcome. */
export function spendRepairTurn(remaining: number): { ok: true; remaining: number } | { ok: false; exitReason: "fuel_exhausted" } {
  if (remaining < REPAIR_TURN_COST) return { ok: false, exitReason: "fuel_exhausted" };
  return { ok: true, remaining: remaining - REPAIR_TURN_COST };
}
