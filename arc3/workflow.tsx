/** @jsxImportSource smthrs */
import { ClaudeCodeAgent, CodexAgent, Task, Trellis, createSmithers, delegationV2Schemas } from "smthrs";
import { z } from "zod/v4";

const input = z.object({ prompt: z.string().min(1), requestId: z.string().min(1) });
const action = z.object({ content: z.string(), rawFinal: z.string() });
const { Workflow, smithers, outputs } = createSmithers({ input, ...delegationV2Schemas, action });

const sol = new CodexAgent({ model: "gpt-5.6-sol", config: { model_reasoning_effort: "xhigh" }, skipGitRepoCheck: true });
const fable = new ClaudeCodeAgent({ model: "claude-fable-5" });

function actionText(value: unknown): string {
  const text = JSON.stringify(value);
  const structured = text.match(/\{\\?"actions\\?"[\s\S]*?\}\s*(?=\"|$)/)?.[0]?.replaceAll('\\"', '"');
  if (structured) {
    try { JSON.parse(structured); return structured; } catch { /* use fallback */ }
  }
  const legacy = text.match(/(?:RESET|ACTION\d+)(?:\s+\d+\s+\d+)?/gi)?.at(-1);
  if (!legacy) throw new Error("Trellis final did not contain a valid ARC action");
  return legacy.toUpperCase();
}

export default smithers((ctx) => {
  const final = (ctx.outputs.dv2Final ?? []).at(-1);
  return <Workflow name="trellis-arc-agi-3-turn">
    <Trellis
      idPrefix={`arc3-${ctx.input.requestId}`}
      prompt={ctx.input.prompt}
      role="fable"
      work="synthesize"
      instructions={'Choose exactly one valid next game action. Return strict JSON with one "actions" entry containing "action_type", plus integer x and y for complex actions. Use Sol to independently challenge the world model and action before settling.'}
      agents={{ sol, fable, terra: sol, luna: fable }}
      outputs={outputs}
      maxConcurrency={2}
      limits={{ maxTotalAuthorTurns: 8, maxAuthorGenerations: 3, maxAuthorDepth: 2, maxNodesPerProgram: 8 }}
    />
    {final ? <Task id="arc-action" output={outputs.action}>{() => ({ content: actionText(final), rawFinal: JSON.stringify(final) })}</Task> : null}
  </Workflow>;
});
