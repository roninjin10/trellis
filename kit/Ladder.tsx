/** @jsxImportSource smthrs */
import { createSmithers } from "smthrs";
import { z } from "zod/v4";
import { MEMORY_MODES } from "../memory/policy";
import { KitScopeContext, type KitScope } from "./scope";
import {
  admissionSchema,
  authorReturnSchema,
  claimSchema,
  gateResultSchema,
  researchReturnSchema,
  settlementSchema,
} from "./schemas";
import type { AuthorRole } from "./seats";

export const kitInputSchema = z.object({
  missionId: z.string().min(1).max(80),
  goal: z.string().min(1).max(4_000),
  memoryMode: z.enum(MEMORY_MODES).default("recall"),
  fuel: z.number().int().min(1).default(8),
  parentRunId: z.string().optional(),
});
export type KitInput = z.infer<typeof kitInputSchema>;

export type KitCtx = {
  input: KitInput;
  settled: (...ids: string[]) => boolean;
} & Record<string, unknown>;

const { Workflow, smithers, outputs } = createSmithers({
  input: kitInputSchema,
  claim: claimSchema,
  authorReturn: authorReturnSchema,
  researchReturn: researchReturnSchema,
  gateResult: gateResultSchema,
  admission: admissionSchema,
  settlement: settlementSchema,
});
export const kitOutputs = outputs;

type OutputProbe = (table: unknown, key: { nodeId: string }) => unknown;

/** Delegates settle only through their `__settle` row; research has no settlement step. */
function settledProbe(ctx: Record<string, unknown>, id: string): boolean {
  const outputMaybe = ctx.outputMaybe as OutputProbe | undefined;
  if (typeof outputMaybe !== "function") return false;
  const targets: [unknown, string][] = [
    [outputs.researchReturn, id],
    [outputs.settlement, `${id}__settle`],
  ];
  for (const [table, nodeId] of targets) {
    try {
      if (outputMaybe.call(ctx, table, { nodeId })) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function script(role: AuthorRole, fn: (ctx: KitCtx) => unknown) {
  const definition = smithers((ctx) => {
    const seed = String((ctx as unknown as { runId?: string }).runId ?? ctx.input.missionId);
    const scope: KitScope = { role, missionId: ctx.input.missionId, mode: ctx.input.memoryMode, fuel: ctx.input.fuel, seed };
    const kitCtx = ctx as unknown as KitCtx;
    kitCtx.settled = (...ids: string[]) => ids.every((id) => settledProbe(ctx as unknown as Record<string, unknown>, id));
    return (
      <Workflow name={`trellis-${role}`}>
        <KitScopeContext.Provider value={scope}>{fn(kitCtx) as never}</KitScopeContext.Provider>
      </Workflow>
    );
  });
  return Object.assign(definition, { trellisRole: role });
}

export const Ladder = { script };
