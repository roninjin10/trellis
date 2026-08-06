import { readFileSync } from "node:fs";
import { z } from "zod/v4";

export const candidateSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  hypothesis: z.string().min(1).max(2_000),
  fableAddendum: z.string().max(8_000).default(""),
  solAddendum: z.string().max(8_000).default(""),
}).strict();
export type Candidate = z.infer<typeof candidateSchema>;

export const BASELINE_CANDIDATE: Candidate = { id: "baseline", hypothesis: "Current validated harness", fableAddendum: "", solAddendum: "" };

export function loadCandidate(path?: string): Candidate {
  if (!path) return BASELINE_CANDIDATE;
  return candidateSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}
