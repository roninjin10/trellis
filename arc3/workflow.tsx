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
  const suffix = ctx.input.requestId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 10);
  const fablePrefix = `a3f_${suffix}`;
  const solPrefix = `a3s_${suffix}`;
  const finals = ctx.outputs.dv2Final ?? [];
  const fableFinal = finals.filter((row) => row.outcome.invocationKey.startsWith(`${fablePrefix}:root:`)).at(-1);
  const solFinal = finals.filter((row) => row.outcome.invocationKey.startsWith(`${solPrefix}:root:`)).at(-1);
  return <Workflow name="trellis-arc-agi-3-turn">
    <Trellis
      idPrefix={fablePrefix}
      prompt={ctx.input.prompt}
      role="fable"
      work="synthesize"
      instructions={'Develop the strongest world model you can and propose exactly one valid next action. Return strict JSON with one "actions" entry containing "action_type", plus integer x and y for complex actions.'}
      agents={{ sol, fable, terra: sol, luna: fable }}
      outputs={outputs}
      maxConcurrency={2}
      limits={{ maxTotalAuthorTurns: 6, maxAuthorGenerations: 3, maxAuthorDepth: 2, maxNodesPerProgram: 8 }}
    />
    {fableFinal ? <Trellis
      idPrefix={solPrefix}
      prompt={`${ctx.input.prompt}\n\nFable's completed proposal and evidence:\n${JSON.stringify(fableFinal)}`}
      role="sol"
      work="synthesize"
      instructions={'Independently critique Fable’s world model and proposal, correct it when needed, and choose the single action that will actually execute. Return strict JSON with one "actions" entry containing "action_type", plus integer x and y for complex actions.'}
      agents={{ sol, fable, terra: fable, luna: sol }}
      outputs={outputs}
      maxConcurrency={2}
      limits={{ maxTotalAuthorTurns: 6, maxAuthorGenerations: 3, maxAuthorDepth: 2, maxNodesPerProgram: 8 }}
    /> : null}
    {solFinal ? <Task id="arc-action" output={outputs.action}>{() => ({ content: actionText(solFinal), rawFinal: JSON.stringify(solFinal) })}</Task> : null}
  </Workflow>;
});
