import { expect, test } from "bun:test";
import { deterministicSample, worstCaseMargin95 } from "./sample";

test("samples deterministically without replacement", () => {
  const games = Array.from({ length: 25 }, (_, i) => `g${i}`);
  const a = deterministicSample(games, 17, "seed");
  expect(a).toEqual(deterministicSample(games, 17, "seed"));
  expect(new Set(a).size).toBe(17);
});

test("17 of 25 has a sub-15pp margin for a bounded 0-1 rate proxy", () => {
  expect(worstCaseMargin95(17, 25)).toBeLessThanOrEqual(0.15);
});
