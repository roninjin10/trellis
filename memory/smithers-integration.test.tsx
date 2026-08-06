/** @jsxImportSource smthrs */
import { beforeAll, describe, expect, test } from "bun:test";
import { Memory, Task, createSmithers, mdxPlugin, renderMdx } from "smthrs";
import { renderWorkflow } from "smthrs/testing";
import { z } from "zod/v4";
import { arcMemoryPolicy } from "./policy";

mdxPlugin();
const { Workflow, smithers, outputs } = createSmithers({ input: z.object({ mode: z.enum(["baseline", "recall", "learn"]) }), result: z.object({ ok: z.boolean() }) });
const probe = smithers((ctx) => <Workflow name="memory-probe"><Memory {...arcMemoryPolicy("LS20", ctx.input.mode)}><Task id="agent-task" output={outputs.result} agent={{ generate: async () => ({ ok: true }) }}>Inspect the game.</Task></Memory></Workflow>);
let FablePrompt: any;
let SolPrompt: any;

beforeAll(async () => {
  FablePrompt = (await import("../prompts/arc3-fable.mdx")).default;
  SolPrompt = (await import("../prompts/arc3-sol.mdx")).default;
});

describe("Smithers memory integration", () => {
  for (const mode of ["baseline", "recall", "learn"] as const) {
    test(`extracts the complete ${mode} policy onto agent tasks`, async () => {
      const frame = await renderWorkflow(probe, { input: { mode } });
      expect(frame.tasks[0]?.memoryConfig).toEqual(arcMemoryPolicy("LS20", mode));
    });
  }

  test("keeps recall bounded", async () => {
    const frame = await renderWorkflow(probe, { input: { mode: "learn" } });
    expect(frame.tasks[0]?.memoryConfig?.maxTokens).toBe(2_048);
  });

  test("renders the Fable MDX evidence hierarchy", () => {
    const prompt = renderMdx(FablePrompt, { transcript: "red moved right" });
    expect(prompt).toContain("Do not trust recalled memory over current-game evidence");
    expect(prompt).toContain("red moved right");
    expect(prompt).toContain("exactly one valid next action");
  });

  test("renders the Sol MDX independent-review contract", () => {
    const prompt = renderMdx(SolPrompt, { transcript: "frame", proposal: "ACTION1" });
    expect(prompt).toContain("Independently critique");
    expect(prompt).toContain("ACTION1");
    expect(prompt).toContain("memory is advisory evidence");
  });
});
