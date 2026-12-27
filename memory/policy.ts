export const MEMORY_MODES = ["baseline", "recall", "learn"] as const;
export type MemoryMode = (typeof MEMORY_MODES)[number];

export type TrellisMemoryPolicy = {
  banks: string[];
  tags: string[];
  recall: "auto" | false;
  budget: "mid";
  maxTokens: number;
  primers: string[];
  retain: "on-complete" | "off";
  tools: boolean;
};

export function arcMemoryPolicy(gameId: string, mode: MemoryMode): TrellisMemoryPolicy {
  const safeGame = gameId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) || "unknown";
  return {
    banks: ["project-trellis-arc3", `game-trellis-arc3-${safeGame}`],
    tags: ["source:run", "scope:main", "branch:main", "stream:arc3"],
    recall: mode === "baseline" ? false : "auto",
    budget: "mid",
    maxTokens: 2_048,
    primers: mode === "baseline" ? [] : ["arc3-strategy", "arc3-world-model"],
    retain: mode === "learn" ? "on-complete" : "off",
    tools: mode === "learn",
  };
}

export const TRELLIS_LANES = ["general", "visual"] as const;
export type TrellisLane = (typeof TRELLIS_LANES)[number];

const sanitizeBank = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80) || "unknown";

export function trellisMemoryPolicy(
  missionId: string,
  level: string,
  lane: TrellisLane,
  taskClass: string,
  mode: MemoryMode,
): TrellisMemoryPolicy {
  const banks = [`mission-${sanitizeBank(missionId)}`, `level-${sanitizeBank(level)}`];
  if (lane === "visual") banks.push("lane-visual");
  return {
    banks,
    tags: ["source:run", "scope:main", `level:${level}`, `lane:${lane}`, `class:${taskClass}`],
    recall: mode === "baseline" ? false : "auto",
    budget: "mid",
    maxTokens: 2_048,
    primers: mode === "baseline" ? [] : [`level-${level}-contract`, `mission-${sanitizeBank(missionId)}-brief`],
    retain: mode === "learn" ? "on-complete" : "off",
    tools: mode === "learn",
  };
}

export type PairedScore = { id: string; baseline: number; candidate: number };

/** Two-sided 95% t critical values for df 1..30; larger samples conservatively reuse df 30. */
const T95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365,
  2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131,
  2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069,
  2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042,
];

export function refinementEvidence(rows: PairedScore[], minimumCases = 17) {
  minimumCases = Math.max(2, minimumCases);
  if (rows.length < minimumCases) return { promote: false, reason: `need ${minimumCases} paired cases`, n: rows.length };
  const deltas = rows.map((row) => row.candidate - row.baseline);
  if (deltas.some((value) => !Number.isFinite(value) || value < -1 || value > 1)) {
    throw new TypeError("paired scores must be finite values in [0, 1]");
  }
  const meanDelta = deltas.reduce((sum, value) => sum + value, 0) / deltas.length;
  const variance = deltas.reduce((sum, value) => sum + (value - meanDelta) ** 2, 0) / (deltas.length - 1);
  const lower95 = meanDelta - T95[Math.min(deltas.length - 1, 30) - 1] * Math.sqrt(variance / deltas.length);
  const regressions = deltas.filter((value) => value < 0).length;
  const promote = lower95 > 0 && regressions / deltas.length <= 0.25;
  return { promote, reason: promote ? "paired evidence clears the promotion gate" : "improvement is not yet reliable", n: rows.length, meanDelta, lower95, regressions };
}
