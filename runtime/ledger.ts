import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod/v4";

export const ledgerRowSchema = z.object({
  runId: z.string().min(1),
  missionId: z.string().min(1),
  level: z.string().min(1),
  lane: z.enum(["general", "visual"]),
  nodeId: z.string().min(1),
  taskClass: z.string().min(1),
  candidateId: z.string().min(1).default("baseline"),
  score: z.number().min(0).max(1),
  tokens: z.number().int().nonnegative(),
  wallMs: z.number().nonnegative(),
  exitReason: z.string().min(1),
});
export type LedgerRow = z.infer<typeof ledgerRowSchema>;

export const DEFAULT_LEDGER_PATH = "results/ledger.jsonl";

export function appendLedgerRow(row: LedgerRow, path = DEFAULT_LEDGER_PATH): LedgerRow {
  const parsed = ledgerRowSchema.parse(row);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(parsed)}\n`);
  return parsed;
}

export function readLedger(filter?: { missionId?: string }, path = DEFAULT_LEDGER_PATH): LedgerRow[] {
  if (!existsSync(path)) return [];
  const rows: LedgerRow[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = ledgerRowSchema.parse(JSON.parse(line));
    if (filter?.missionId && row.missionId !== filter.missionId) continue;
    rows.push(row);
  }
  return rows;
}
