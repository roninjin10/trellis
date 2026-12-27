/** @jsxImportSource smthrs */
import { describe, expect, test } from "bun:test";
import { renderWorkflow } from "smthrs/testing";
import { Delegate, Gate, Ladder, Parallel, Research, Sequence } from "./index";
import { seatSpec } from "./seats";
import { LIMITS, TRELLIS_META, type TrellisNodeMeta } from "./contract";
import { trellisMemoryPolicy } from "../memory/policy";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGateCommand } from "./gate";
import { evidenceFileFor } from "./prompts";

const input = { missionId: "m-test", goal: "ship the thing", memoryMode: "learn" as const, fuel: 8 };

// Structural, not RenderedWorkflow<unknown>: the rendered frame is generic over
// the workflow's own schema map, which does not narrow to `unknown`.
type RenderedTask = { nodeId: string; kind?: string; agent?: unknown; meta?: Record<string, unknown> | null; prompt?: string; memoryConfig?: Record<string, unknown> };
type Frame = { tasks: readonly RenderedTask[] };

const task = (frame: Frame, id: string) => {
  const found = frame.tasks.find((candidate) => candidate.nodeId === id);
  if (!found) throw new Error(`task ${id} not rendered; have ${frame.tasks.map((t) => t.nodeId).join(",")}`);
  return found;
};
const meta = (frame: Frame, id: string) => task(frame, id).meta?.[TRELLIS_META] as TrellisNodeMeta;
// Seats are failover chains across the subscription fleet, so a task's `agent`
// is an array. Assert on the first rung: every rung of a seat is constructed
// with the same model and authority options, only a different account.
const cliEngine = (frame: Frame, id: string) => {
  const agent = task(frame, id).agent as unknown as { cliEngine?: string } | { cliEngine?: string }[];
  return (Array.isArray(agent) ? agent[0] : agent)?.cliEngine;
};
const agentOpts = (frame: Frame, id: string) => {
  const agent = task(frame, id).agent as unknown as { opts: Record<string, unknown> } | { opts: Record<string, unknown> }[];
  const rung = Array.isArray(agent) ? agent[0] : agent;
  if (!rung?.opts) throw new Error(`task ${id} has no resolvable agent options`);
  return rung.opts;
};

describe("kit graph extraction", () => {
  test("sol delegates compile the write-capable terra seat plus settlement", async () => {
    const script = Ladder.script("sol", () => (
      <Sequence>
        <Delegate id="impl" goal="implement the parser" acceptance={[{ id: "parses", criterion: "parses fixtures" }]} budget={{ tokens: 1_000 }} />
        <Gate id="tests" command="bun test" />
      </Sequence>
    ));
    const frame = await renderWorkflow(script, { input });
    expect(meta(frame, "impl")).toMatchObject({ kind: "delegate-worker", seat: "terra", taskClass: "general", id: "impl" });
    expect(agentOpts(frame, "impl")).toMatchObject({ model: "gpt-5.6-terra", sandbox: "workspace-write" });
    expect(task(frame, "impl").memoryConfig).toEqual(trellisMemoryPolicy("m-test", "terra", "general", "general", "learn"));
    expect(meta(frame, "impl__settle")?.kind).toBe("delegate-settle");
    const gate = meta(frame, "tests");
    expect(gate).toMatchObject({ kind: "gate", command: "bun test" });
    expect(task(frame, "tests").agent).toBeUndefined();
  });

  test("fable delegates compile read-only opus authors with admit + settle", async () => {
    const script = Ladder.script("fable", () => (
      <Sequence>
        <Delegate id="obj" goal="objective one" acceptance={["done"]} budget={{ fuel: 3 }} />
      </Sequence>
    ));
    const frame = await renderWorkflow(script, { input });
    expect(meta(frame, "obj")).toMatchObject({ kind: "delegate-author", seat: "opus" });
    expect(cliEngine(frame, "obj")).toBe("claude-code");
    expect(agentOpts(frame, "obj").model).toBe("claude-opus-5");
    expect(agentOpts(frame, "obj").tools).toEqual(["Read", "Glob", "Grep", "WebFetch", "WebSearch"]);
    expect(meta(frame, "obj__admit")?.kind).toBe("delegate-admit");
    expect(meta(frame, "obj__settle")?.kind).toBe("delegate-settle");
    expect(task(frame, "obj").memoryConfig?.banks).toEqual(["mission-m-test", "level-opus"]);
  });

  test("opus delegates compile read-only sol seats", async () => {
    const script = Ladder.script("opus", () => <Delegate id="w" goal="workstream" acceptance={["done"]} />);
    const frame = await renderWorkflow(script, { input });
    expect(meta(frame, "w")).toMatchObject({ kind: "delegate-author", seat: "sol" });
    expect(agentOpts(frame, "w")).toMatchObject({ model: "gpt-5.6-sol", sandbox: "read-only" });
  });

  test("visual taskClass at fable/opus routes to the kimi lane with lane-visual memory", async () => {
    const script = Ladder.script("fable", () => (
      <Parallel>
        <Delegate id="ui" goal="build the panel" taskClass="ui" acceptance={["done"]} budget={{ fuel: 2 }} />
        <Delegate id="logic" goal="wire the data" acceptance={["done"]} budget={{ fuel: 2 }} />
      </Parallel>
    ));
    const frame = await renderWorkflow(script, { input });
    expect(meta(frame, "ui")).toMatchObject({ kind: "delegate-author", seat: "kimi", taskClass: "ui" });
    expect(cliEngine(frame, "ui")).toBe("opencode");
    expect(agentOpts(frame, "ui").model).toBe("kimi-for-coding/k3");
    expect(task(frame, "ui").memoryConfig?.banks).toEqual(["mission-m-test", "level-kimi", "lane-visual"]);
    expect(meta(frame, "logic")).toMatchObject({ seat: "opus", taskClass: "general" });
  });

  test("kimi orchestrator delegates compile write-capable kimi specialists", async () => {
    const script = Ladder.script("kimi", () => <Delegate id="panel" goal="implement the run-tree panel" taskClass="ui" acceptance={["done"]} />);
    const frame = await renderWorkflow(script, { input });
    expect(meta(frame, "panel")).toMatchObject({ kind: "delegate-worker", seat: "kimi-specialist" });
    expect(cliEngine(frame, "panel")).toBe("opencode");
    expect(agentOpts(frame, "panel").model).toBe("kimi-for-coding/k3");
    expect(task(frame, "panel").memoryConfig?.banks).toContain("lane-visual");
  });

  test("visual taskClass at sol level has no lane and fails render", async () => {
    const script = Ladder.script("sol", () => <Delegate id="ui" goal="modal" taskClass="ui" acceptance={["done"]} />);
    await expect(renderWorkflow(script, { input })).rejects.toThrow(/no lane/);
  });

  test("research compiles the read-only luna seat", async () => {
    const script = Ladder.script("opus", () => <Research id="q" question="how does X work" sources={["repo", "docs"]} />);
    const frame = await renderWorkflow(script, { input });
    expect(meta(frame, "q")).toMatchObject({ kind: "research", seat: "luna", sources: ["repo", "docs"] });
    expect(agentOpts(frame, "q")).toMatchObject({ model: "gpt-5.6-luna", sandbox: "read-only" });
    expect(task(frame, "q").memoryConfig?.banks).toEqual(["mission-m-test", "level-luna"]);
  });

  test("research sources outside web|repo|docs are rejected at render", async () => {
    const script = Ladder.script("fable", () => <Research id="q" question="x" sources={["repo", "twitter" as never]} />);
    await expect(renderWorkflow(script, { input })).rejects.toThrow(/subset of web\|repo\|docs/);
  });

  test("baseline mode disables recall and retention on every seat", async () => {
    const script = Ladder.script("fable", () => (
      <Sequence>
        <Research id="q" question="x" sources={["web"]} />
        <Delegate id="d" goal="y" acceptance={["done"]} budget={{ fuel: 2 }} />
      </Sequence>
    ));
    const frame = await renderWorkflow(script, { input: { ...input, memoryMode: "baseline" as const } });
    for (const id of ["q", "d"]) {
      expect(task(frame, id).memoryConfig).toMatchObject({ recall: false, retain: "off", maxTokens: 2_048 });
    }
  });

  test("ctx.settled is false during static render and gates conditional structure", async () => {
    const script = Ladder.script("sol", (ctx) => (
      <Sequence>
        <Delegate id="a" goal="x" acceptance={["done"]} />
        {ctx.settled("a") ? <Gate id="g" command="true" /> : null}
      </Sequence>
    ));
    const frame = await renderWorkflow(script, { input });
    expect(frame.tasks.map((t) => t.nodeId)).not.toContain("g");
  });

  test("a delegate is settled only by its settlement row", async () => {
    const script = Ladder.script("sol", (ctx) => (
      <Sequence>
        <Delegate id="a" goal="x" acceptance={["done"]} />
        {ctx.settled("a") ? <Gate id="g" command="true" /> : null}
      </Sequence>
    ));
    const probe = async (table: string, nodeId: string) => {
      const frame = await renderWorkflow(script, { input, outputs: { [table]: [{ nodeId, iteration: 0 }] } });
      return frame.tasks.some((t) => t.nodeId === "g");
    };
    expect(await probe("authorReturn", "a")).toBe(false);
    expect(await probe("claim", "a")).toBe(false);
    expect(await probe("settlement", "a__settle")).toBe(true);
    expect(await probe("researchReturn", "a")).toBe(true);
  });

  test("evidence paths are scoped by run within a mission", async () => {
    const script = Ladder.script("sol", () => <Delegate id="impl" goal="x" acceptance={["done"]} />);
    for (const runId of ["run-a", "run-b"]) {
      const frame = await renderWorkflow(script, { input, runId });
      const path = evidenceFileFor(input.missionId, "X", runId);
      expect(path).toBe(`missions/m-test/evidence/${runId}/X.txt`);
      expect(task(frame, "impl").prompt).toContain(path);
    }
  });
});

describe("gate evidence capture", () => {
  test("bounds large command output without losing the failure status", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trellis-gate-"));
    const evidencePath = join(dir, "smoke.txt");
    try {
      const result = await runGateCommand({
        id: "smoke",
        command: `printf '%0${LIMITS.gateOutputChars + 1}d' 0; printf 'diagnostic\\n' >&2; exit 7`,
        evidencePath,
      });
      expect(result).toMatchObject({ exitCode: 7, passed: false, captured: true });
      expect(result.output.length).toBeGreaterThan(0);
      expect(result.output.length).toBeLessThanOrEqual(LIMITS.gateOutputChars);
      expect(readFileSync(evidencePath, "utf8")).toBe(`${result.output.trimEnd()}\nexit=7\n`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("writes the bounded terminal output and exit code to the mission evidence path", async () => {
    const evidencePath = join(import.meta.dir, "..", "missions", "gate-capture-test", "evidence", "smoke.txt");
    try {
      const result = await runGateCommand({ id: "smoke", command: "printf 'stdout\\n'; printf 'stderr\\n' >&2", evidencePath });
      expect(result).toMatchObject({ exitCode: 0, passed: true, evidencePath, captured: true });
      expect(readFileSync(evidencePath, "utf8")).toBe("stdout\nstderr\nexit=0\n");
    } finally {
      rmSync(join(import.meta.dir, "..", "missions", "gate-capture-test"), { recursive: true, force: true });
    }
  });
});

describe("seat fleet wiring", () => {
  test("author and worker seats are failover chains, not single accounts", () => {
    // A rate limit on one subscription must never stall a mission, so every
    // seat resolves to a chain across the registered fleet.
    for (const seat of ["fable", "opus", "sol", "terra", "luna"] as const) {
      const agent = seatSpec(seat, "run-1").agent;
      expect(Array.isArray(agent)).toBeTrue();
      expect((agent as unknown[]).length).toBeGreaterThan(0);
    }
  });

  test("pooling never widens a seat's authority", () => {
    // Regression guard: pooled rungs are constructed by fallbackAgents, which
    // ignored caller options before agentOptions existed — a pooled author
    // would have come back workspace-writable.
    const readOnly = seatSpec("sol", "run-1").agent as { opts?: Record<string, unknown> }[];
    for (const rung of readOnly) expect(rung.opts?.sandbox).toBe("read-only");
    const writable = seatSpec("terra", "run-1").agent as { opts?: Record<string, unknown> }[];
    for (const rung of writable) expect(rung.opts?.sandbox).toBe("workspace-write");
  });

  test("the same run id yields a stable chain order across renders", () => {
    // seed: runId keeps one run's chain stable so the engine's per-rung quota
    // skipping stays precise; a bare fallbackAgents() would reshuffle per frame.
    // Compare account identity, not object identity: the stock tail agent gets a
    // fresh auto-generated id per construction and would never compare equal.
    const order = (seed: string) =>
      (seatSpec("opus", seed).agent as { opts?: Record<string, unknown> }[])
        .map((rung) => String(rung.opts?.configDir ?? "tail"));
    expect(order("run-a")).toEqual(order("run-a"));
    expect(order("run-a").at(-1)).toBe("tail");
  });
});
