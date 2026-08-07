import { describe, expect, test } from "bun:test";
import { splitAuthorFuel, spendRepairTurn } from "./fuel";
import { fuelBudgetText } from "../kit/prompts";
import { repairPacket } from "./author";

describe("author fuel partitioning", () => {
  test("splits the grant immutably and exactly across children plus the parent", () => {
    const outcome = splitAuthorFuel(9, ["b", "a"]);
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.split.allocatedTurns).toBe(9);
    expect(outcome.split.parentTurns + outcome.split.childTurns.a! + outcome.split.childTurns.b!).toBe(9);
    expect(outcome.split.childTurns.a).toBe(3);
    expect(outcome.split.childTurns.b).toBe(3);
  });

  test("is deterministic regardless of child id order", () => {
    const first = splitAuthorFuel(10, ["x", "y", "z"]);
    const second = splitAuthorFuel(10, ["z", "y", "x"]);
    expect(first).toEqual(second);
  });

  test("every child gets at least one turn when affordable", () => {
    const outcome = splitAuthorFuel(5, ["a", "b"]);
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.split.childTurns.a).toBeGreaterThanOrEqual(1);
    expect(outcome.split.childTurns.b).toBeGreaterThanOrEqual(1);
    expect(outcome.split.parentTurns).toBeGreaterThanOrEqual(1);
  });

  test("exhaustion is a typed terminal outcome", () => {
    const outcome = splitAuthorFuel(2, ["a", "b"]);
    expect(outcome).toEqual({ ok: false, exitReason: "fuel_exhausted", needed: 3, remaining: 2 });
    expect(splitAuthorFuel(0, []).ok).toBeFalse();
  });

  test("repair turns consume fuel and can exhaust it", () => {
    expect(spendRepairTurn(3)).toEqual({ ok: true, remaining: 2 });
    expect(spendRepairTurn(0)).toEqual({ ok: false, exitReason: "fuel_exhausted" });
  });
});

describe("fuel guidance in prompts", () => {
  test("states the spendable ceiling in the author's own numbers", () => {
    // Authors kept handing their whole grant to a child, leaving nothing for
    // their own continuation, because the contract only stated the rule
    // abstractly. The prompt now does the arithmetic.
    expect(fuelBudgetText(3)).toContain("grant is 3");
    expect(fuelBudgetText(3)).toContain("<= 2");
    expect(fuelBudgetText(3)).toContain("fuel: 2");
  });

  test("tells an author with grant 1 that it cannot delegate to another author", () => {
    const text = fuelBudgetText(1);
    expect(text).toContain("<= 0");
    expect(text).toContain("may not delegate to another author level");
  });

  test("repair packet states the REDUCED grant after the repair turn is spent", () => {
    // The repair itself costs fuel, so a packet quoting the original grant made
    // a fuel_overrun harder to fix than it was to cause.
    const packet = repairPacket([{ stage: "lint", code: "fuel_overrun", message: "too much" }], 2);
    expect(packet).toContain("fuel_overrun");
    expect(packet).toContain("now 2 author turn(s)");
    expect(packet).toContain("<= 1");
    expect(repairPacket([{ stage: "lint", code: "x", message: "y" }])).not.toContain("author turn(s)");
  });
});
