import { expect, test } from "bun:test";
import { createSerialQueue } from "./serialQueue";

test("serializes concurrent official evaluator requests and survives failures", async () => {
  const enqueue = createSerialQueue();
  const events: string[] = [];
  const first = enqueue(async () => { events.push("first:start"); await Bun.sleep(5); events.push("first:end"); return 1; });
  const failed = enqueue(async () => { events.push("failed:start"); throw new Error("expected"); });
  const last = enqueue(async () => { events.push("last:start"); return 3; });
  await expect(first).resolves.toBe(1);
  await expect(failed).rejects.toThrow("expected");
  await expect(last).resolves.toBe(3);
  expect(events).toEqual(["first:start", "first:end", "failed:start", "last:start"]);
});

test("bounds parallel benchmark turns", async () => {
  const enqueue = createSerialQueue(2);
  let active = 0, peak = 0;
  await Promise.all(Array.from({ length: 10 }, () => enqueue(async () => {
    active++; peak = Math.max(peak, active); await Bun.sleep(2); active--;
  })));
  expect(peak).toBe(2);
});
