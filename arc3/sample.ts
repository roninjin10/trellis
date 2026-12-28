import { createHash } from "node:crypto";

export function deterministicSample(games: string[], size: number, seed: string): string[] {
  const uniqueGames = new Set(games);
  if (!Number.isInteger(size) || size < 1 || size > uniqueGames.size) throw new Error("invalid sample size");
  return [...uniqueGames].map((game) => ({
    game,
    rank: createHash("sha256").update(`${seed}\0${game}`).digest("hex"),
  })).sort((a, b) => a.rank.localeCompare(b.rank)).slice(0, size).map(({ game }) => game).sort();
}

export function worstCaseMargin95(sampleSize: number, populationSize: number): number {
  // Design aid for bounded 0-1 rates only. ARC's official RHAE can exceed 1,
  // so the scored report uses the observed sample variance instead.
  if (sampleSize >= populationSize) return 0;
  const fpc = Math.sqrt((populationSize - sampleSize) / (populationSize - 1));
  return 1.96 * 0.5 / Math.sqrt(sampleSize) * fpc;
}

if (import.meta.main) {
  const population = Number(process.argv[2] ?? 25);
  const size = Number(process.argv[3] ?? 17);
  console.log(JSON.stringify({ population, size, worstCaseMargin95: worstCaseMargin95(size, population) }, null, 2));
}
