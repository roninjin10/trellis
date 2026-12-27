import { expect, test } from "bun:test";
import { createSerialQueue } from "./serialQueue";

for (const limit of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  test(`rejects invalid queue concurrency ${limit}`, () => {
    expect(() => createSerialQueue(limit)).toThrow(TypeError);
  });
}

for (const failure of ["throw", "reject"]) {
  test(`serializes evaluator requests and releases the slot after a ${failure}`, async () => {
    const enqueue = createSerialQueue();
    const events: string[] = [];
    const first = enqueue(async () => {
      events.push("first:start");
      await Promise.resolve();
      events.push("first:end");
      return 1;
    });
    const failed = enqueue(() => {
      events.push("failed:start");
      const error = new Error("expected");
      if (failure === "throw") throw error;
      return Promise.reject(error);
    });
    const last = enqueue(async () => { events.push("last:start"); return 3; });
    await expect(first).resolves.toBe(1);
    await expect(failed).rejects.toThrow("expected");
    await expect(last).resolves.toBe(3);
    expect(events).toEqual(["first:start", "first:end", "failed:start", "last:start"]);
  });
}

test("starts waiting work when any slot frees up", async () => {
  const enqueue = createSerialQueue(2);
  const events: string[] = [];
  let releaseSlow!: () => void;
  const blocked = new Promise<void>((resolve) => { releaseSlow = resolve; });
  const slow = enqueue(async () => {
    await blocked;
    events.push("slow:end");
  });
  const fast = enqueue(async () => { events.push("fast:end"); });
  const queued = enqueue(async () => { events.push("queued:start"); });
  await queued;
  releaseSlow();
  await Promise.all([fast, slow]);
  expect(events).toEqual(["fast:end", "queued:start", "slow:end"]);
});

test("bounds parallel benchmark turns", async () => {
  const enqueue = createSerialQueue(2);
  let active = 0, peak = 0;
  await Promise.all(Array.from({ length: 10 }, () => enqueue(async () => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
  })));
  expect(peak).toBe(2);
});
