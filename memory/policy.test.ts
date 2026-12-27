import { describe, expect, test } from "bun:test";
import { arcMemoryPolicy, refinementEvidence } from "./policy";

describe("ARC Hindsight policy", () => {
  test("baseline cannot recall or write", () => {
    expect(arcMemoryPolicy("LS20", "baseline")).toMatchObject({ recall: false, retain: "off", tools: false });
  });
  test("recall arm cannot contaminate memory", () => {
    expect(arcMemoryPolicy("LS20", "recall")).toMatchObject({ recall: "auto", retain: "off", tools: false });
  });
  test("learning arm recalls and retains verified completions", () => {
    expect(arcMemoryPolicy("LS20", "learn")).toMatchObject({ recall: "auto", retain: "on-complete", tools: true });
  });
  test("isolates game memory while sharing project strategy", () => {
    expect(arcMemoryPolicy("weird/id", "learn").banks).toEqual(["project-trellis-arc3", "game-trellis-arc3-weird-id"]);
  });
});

describe("refinement promotion gate", () => {
  test("rejects underpowered evidence", () => expect(refinementEvidence([], 17).promote).toBeFalse());
  test("rejects noisy improvements", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: String(i), baseline: 0.5, candidate: i % 2 ? 0.7 : 0.4 }));
    expect(refinementEvidence(rows).promote).toBeFalse();
  });
  test("requires two observations to estimate variance even with a custom minimum", () => {
    expect(refinementEvidence([{ id: "one", baseline: 0, candidate: 1 }], 1).promote).toBeFalse();
  });
  test("small samples use the t critical value", () => {
    const candidates = [0.625, 0.625, 0.625, 0.625, 0, ...Array<number>(12).fill(0.125)];
    const evidence = refinementEvidence(candidates.map((candidate, i) => ({ id: String(i), baseline: 0.125, candidate })));
    expect(evidence.lower95).toBeLessThan(0);
    expect(evidence.promote).toBeFalse();
  });
  test("promotes consistent paired gains", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: String(i), baseline: 0.4, candidate: 0.6 }));
    expect(refinementEvidence(rows).promote).toBeTrue();
  });
});
