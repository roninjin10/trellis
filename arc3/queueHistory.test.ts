import { expect, test } from "bun:test";
import { createSerialQueue } from "./serialQueue";

type Kind = "resolve" | "reject" | "throw";
type Task = { kind: Kind; settled: boolean; outcome: Kind | "pending" | "wrong"; settle: () => void };

// Mulberry32: the width and seed in a test name fully reproduce its history.
function createRandom(seed: number) {
  return (bound: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % bound;
  };
}

// A new macrotask runs only once every pending microtask has drained.
const quiesce = () => new Promise<void>((resolve) => { setImmediate(resolve); });

async function runHistory(width: number, seed: number) {
  const random = createRandom(seed);
  const enqueue = createSerialQueue(width);
  const tasks: Task[] = [];
  const started: number[] = [];
  const running: number[] = [];
  const history: string[] = [];
  let peak = 0;

  function add(kind: Kind) {
    const id = tasks.length;
    const token = new Error(`task ${id}`);
    let resolve!: (value: unknown) => void, reject!: (reason: unknown) => void;
    const deferred = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
    const task: Task = {
      kind, settled: false, outcome: "pending",
      settle: () => kind === "resolve" ? resolve(token) : reject(token),
    };
    tasks.push(task);
    history.push(`+${id}:${kind}`);
    enqueue(() => {
      started.push(id);
      peak = Math.max(peak, running.length + 1);
      if (kind === "throw") throw token;
      running.push(id);
      return deferred;
    }).then(
      (value) => { task.outcome = kind === "resolve" && value === token ? kind : "wrong"; },
      (reason) => { task.outcome = kind !== "resolve" && reason === token ? kind : "wrong"; },
    );
  }

  function settleOne() {
    const id = running.splice(random(running.length), 1)[0]!;
    history.push(`-${id}`);
    tasks[id]!.settled = true;
    tasks[id]!.settle();
  }

  // At rest, FIFO order and work conservation determine exactly which prefix has started.
  async function check() {
    await quiesce();
    let held = 0, prefix = 0;
    while (prefix < tasks.length && held < width) {
      const task = tasks[prefix++]!;
      if (task.kind !== "throw" && !task.settled) held++;
    }
    const label = `width=${width} seed=${seed} history=${history.join(" ")}`;
    expect(started, label).toEqual(Array.from({ length: prefix }, (_, id) => id));
    expect(tasks.map((task) => task.outcome), label).toEqual(tasks.map((task, id) =>
      task.settled || (task.kind === "throw" && id < prefix) ? task.kind : "pending"));
    expect(peak, label).toBeLessThanOrEqual(width);
  }

  // The second epoch starts from idle, so it exposes slots leaked or invented by the first.
  for (let epoch = 0; epoch < 2; epoch++) {
    for (let i = 0; i < width + 2; i++) add(random(2) ? "resolve" : "reject");
    await check();
    for (let round = 0; round < 10; round++) {
      for (let ops = 1 + random(5); ops > 0; ops--) {
        if (running.length && random(2)) settleOne();
        else add((["resolve", "reject", "throw"] as const)[random(3)]!);
        // Stop partway through a handoff so later operations can race with it.
        for (let hops = random(4); hops > 0; hops--) await Promise.resolve();
      }
      await check();
    }
    while (running.length) {
      for (let batch = 1 + random(running.length); batch > 0; batch--) settleOne();
      await check();
    }
    expect(started.length).toBe(tasks.length);
  }
}

for (const width of [1, 2, 3, 7]) {
  for (let seed = 1; seed <= 12; seed++) {
    test(`keeps FIFO order, capacity and outcomes for width ${width}, seed ${seed}`, () => runHistory(width, seed));
  }
}
