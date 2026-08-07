/** @jsxImportSource smthrs */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { mdxPlugin } from "smthrs";
import { renderWorkflow } from "smthrs/testing";
import { contentFromOutput, reviewFromOutput } from "./output";

mdxPlugin();
const { default: workflow } = await import("./workflow");

const candidate = { id: "baseline", hypothesis: "test", fableAddendum: "", solAddendum: "" };
const review = { analysis: "plan", recommendedAction: "ACTION1" };
const baseInput = {
  promptPath: join(import.meta.dir, "..", "README.md"),
  requestId: "arc-workflow-test",
  gameId: "ls20-test",
  memoryMode: "baseline" as const,
  candidate,
};

describe("ARC per-game planning", () => {
  test("starts with Fable when the game has no cached plan", async () => {
    const frame = await renderWorkflow(workflow, { input: baseInput });
    expect(frame.tasks.map((task) => task.nodeId)).toEqual(["fable-orchestrate"]);
  });

  test("skips Fable and Opus on later action turns", async () => {
    const frame = await renderWorkflow(workflow, {
      input: { ...baseInput, plannedFable: review, plannedOpus: review },
    });
    expect(frame.tasks.map((task) => task.nodeId)).toEqual(["sol-review"]);
  });

  test("rehydrates the persisted planning rows from Smithers output", () => {
    expect(reviewFromOutput(JSON.stringify({ analysis: "world", recommended_action: "ACTION6 4 2" }))).toEqual({
      analysis: "world",
      recommendedAction: "ACTION6 4 2",
    });
  });

  test("extracts an action from a nested Smithers output row", () => {
    expect(contentFromOutput(JSON.stringify({ output: { content: "ACTION1" } }))).toBe("ACTION1");
  });
});
