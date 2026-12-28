import { expect, test } from "bun:test";
import { deterministicSample, worstCaseMargin95 } from "./sample";

test("samples deterministically without replacement", () => {
  const games = Array.from({ length: 25 }, (_, i) => `g${i}`);
  const a = deterministicSample(games, 17, "seed");
  expect(a).toEqual(deterministicSample(games, 17, "seed"));
  expect(a).toEqual(deterministicSample([...games].reverse(), 17, "seed"));
  expect(new Set(a).size).toBe(17);
  expect(a.every((game) => games.includes(game))).toBe(true);
});

test("the same seed selects the same games as the Python runner even with repeated IDs", () => {
  const games = ["a", "b", "c", "d", "e", "d"];
  expect(deterministicSample(games, 2, "seed")).toEqual(["a", "e"]);
  expect(deterministicSample(games, 2, "frozen")).toEqual(["a", "c"]);
});

test("17 of 25 has a sub-15pp margin for a bounded 0-1 rate proxy", () => {
  expect(worstCaseMargin95(17, 25)).toBeLessThanOrEqual(0.15);
});

test("sampling every unique game returns a sorted manifest without mutating the input", () => {
  const games = ["c", "a", "b", "a"];
  expect(deterministicSample(games, 3, "seed")).toEqual(["a", "b", "c"]);
  expect(games).toEqual(["c", "a", "b", "a"]);
});

test("a census has no sampling margin", () => {
  expect(worstCaseMargin95(3, 3)).toBe(0);
});

test("rejects a sample larger than the number of distinct game IDs", () => {
  expect(() => deterministicSample(["a", "b", "a"], 3, "seed")).toThrow("invalid sample size");
});

for (const size of [0, -1, 1.5, NaN, Infinity, 4]) {
  test(`rejects invalid sample size ${size}`, () => {
    expect(() => deterministicSample(["a", "b", "c"], size, "seed")).toThrow("invalid sample size");
  });
}
