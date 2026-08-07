import { z } from "zod/v4";
import { LIMITS } from "./contract";

export const acceptanceCriterionSchema = z.object({
  id: z.string().min(1).max(120),
  criterion: z.string().min(1).max(LIMITS.criterionChars),
});
export type AcceptanceCriterion = z.infer<typeof acceptanceCriterionSchema>;
export type AcceptanceInput = string | AcceptanceCriterion;

export function normalizeAcceptance(items: readonly AcceptanceInput[]): AcceptanceCriterion[] {
  return items.map((item) => (typeof item === "string" ? { id: item, criterion: item } : item));
}

export const budgetSchema = z.object({
  tokens: z.number().int().positive().optional(),
  wallMs: z.number().int().positive().optional(),
  fuel: z.number().int().positive().optional(),
});
export type Budget = z.infer<typeof budgetSchema>;

export const evidenceSchema = z.object({
  id: z.string().min(1).max(120),
  kind: z.enum(["file", "output", "command", "test", "artifact"]),
  locator: z.string().min(1).max(1_000),
  summary: z.string().max(500).default(""),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const claimSchema = z.object({
  status: z.enum(["complete", "blocked"]),
  summary: z.string().max(2_000).default(""),
  acceptance: z.array(
    z.object({
      criterionId: z.string().min(1),
      status: z.enum(["passed", "failed", "unknown"]),
      evidenceIds: z.array(z.string()).default([]),
      explanation: z.string().max(1_000).default(""),
    }),
  ),
  evidence: z.array(evidenceSchema).default([]),
});
export type Claim = z.infer<typeof claimSchema>;

export const authorReturnSchema = z.object({
  script: z.string().min(1),
  summary: z.string().max(1_000).default(""),
});
export type AuthorReturn = z.infer<typeof authorReturnSchema>;

export const researchReturnSchema = z.object({
  answer: z.string().max(4_000),
  sources: z.array(z.object({ locator: z.string().min(1), note: z.string().max(500).default("") })).max(16),
});
export type ResearchReturn = z.infer<typeof researchReturnSchema>;

export const RESEARCH_SOURCES = ["web", "repo", "docs"] as const;
export type ResearchSource = (typeof RESEARCH_SOURCES)[number];

export const gateResultSchema = z.object({
  command: z.string(),
  cwd: z.string(),
  exitCode: z.number().int(),
  passed: z.boolean(),
  output: z.string(),
  evidencePath: z.string().optional(),
  captured: z.boolean().optional(),
});
export type GateResultRow = z.infer<typeof gateResultSchema>;

/** Stage is a closed set so a parsed row keeps the narrow Diagnostic type. */
export const diagnosticSchema = z.object({
  stage: z.enum(["typecheck", "render", "lint"]),
  code: z.string(),
  message: z.string(),
});

export const admissionSchema = z.object({
  admitted: z.boolean(),
  childRunId: z.string().default(""),
  scriptPath: z.string().default(""),
  fuelRemaining: z.number().int().nonnegative().default(0),
  exitReason: z.string().default(""),
  diagnostics: z.array(diagnosticSchema).default([]),
});
export type AdmissionRow = z.infer<typeof admissionSchema>;

export const settlementSchema = z.object({
  status: z.enum(["settled", "runtime_failed"]),
  exitReason: z.string().default(""),
  score: z.number().min(0).max(1),
  mismatches: z.array(z.string()).default([]),
  claim: claimSchema.optional(),
  childRunId: z.string().default(""),
});
export type SettlementRow = z.infer<typeof settlementSchema>;
