/** @jsxImportSource smthrs */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { mdxPlugin } from "smthrs";
import { renderWorkflow } from "smthrs/testing";
import { contentFromOutput, reviewFromOutput } from "./output";

mdxPlugin();
const { default: workflow, actionText } = await import("./workflow");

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

  test("delivers solAddendum to Sol on cached turns and not to Opus", async () => {
    const input = { ...baseInput, candidate: { ...candidate, solAddendum: "SOL-SENTINEL" }, plannedFable: review };
    const solFrame = await renderWorkflow(workflow, { input: { ...input, plannedOpus: review } });
    expect(solFrame.tasks.map((task) => task.nodeId)).toEqual(["sol-review"]);
    expect(solFrame.tasks[0]?.prompt).toContain("SOL-SENTINEL");
    const opusFrame = await renderWorkflow(workflow, { input });
    expect(opusFrame.tasks.map((task) => task.nodeId)).toEqual(["opus-orchestrate"]);
    expect(opusFrame.tasks[0]?.prompt).not.toContain("SOL-SENTINEL");
  });

  const actions = { actions: [{ action_type: "ACTION6", x: 4, y: 2 }] };
  for (const [name, content] of [
    ["compact", JSON.stringify(actions)],
    ["object", actions],
    ["after invalid output", '{"actions": ?} then ' + JSON.stringify(actions)],
    ["spaced", '{ "actions": [{"action_type":"ACTION6","x":4,"y":2}] }'],
    ["multiline", JSON.stringify(actions, null, 2)],
    ["fenced", "```json\n" + JSON.stringify(actions, null, 2) + "\n```"],
  ] as const) {
    test(`preserves ACTION6 coordinates in ${name} JSON`, () => {
      expect(JSON.parse(actionText(content))).toEqual(actions);
    });
  }

  test("retains legacy actions with coordinates and rejects unrelated text", () => {
    expect(actionText("Try ACTION1. Final: ACTION6 4 2")).toBe("ACTION6 4 2");
    expect(() => actionText("no move")).toThrow("valid ARC action");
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
