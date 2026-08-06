/** @jsxImportSource smthrs */
import { ClaudeCodeAgent, CodexAgent, Task, createSmithers, delegationV2Schemas, renderMdx } from "smthrs";
import { z } from "zod/v4";
import { readFileSync } from "node:fs";
import { MemoryTrellis } from "../components/MemoryTrellis";
import { MEMORY_MODES, arcMemoryPolicy } from "../memory/policy";
import FablePrompt from "../prompts/arc3-fable.mdx";
import SolPrompt from "../prompts/arc3-sol.mdx";
import { candidateSchema } from "../optimization/candidate";

const input = z.object({ promptPath: z.string().min(1), requestId: z.string().min(1), gameId: z.string().min(1), memoryMode: z.enum(MEMORY_MODES).default("learn"), candidate: candidateSchema });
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
  const prompt = readFileSync(ctx.input.promptPath, "utf8");
  const suffix = ctx.input.requestId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 10);
  const fablePrefix = `a3f_${suffix}`;
  const solPrefix = `a3s_${suffix}`;
  const finals = ctx.outputs.dv2Final ?? [];
  const fableFinal = finals.filter((row) => row.outcome.invocationKey.startsWith(`${fablePrefix}:root:`)).at(-1);
  const solFinal = finals.filter((row) => row.outcome.invocationKey.startsWith(`${solPrefix}:root:`)).at(-1);
  const memory = arcMemoryPolicy(ctx.input.gameId, ctx.input.memoryMode);
  return <Workflow name="trellis-arc-agi-3-turn">
    <MemoryTrellis memory={memory}
      idPrefix={fablePrefix}
      prompt="Choose the strongest valid next ARC-AGI-3 action from the supplied game transcript."
      role="fable"
      work="synthesize"
      instructions={`${renderMdx(FablePrompt, { transcript: prompt })}\n\nCandidate addendum:\n${ctx.input.candidate.fableAddendum || "None."}`}
      semanticRevision={ctx.input.candidate.id}
      agents={{ sol, fable, terra: sol, luna: fable }}
      outputs={outputs}
      maxConcurrency={2}
      limits={{ maxTotalAuthorTurns: 6, maxAuthorGenerations: 3, maxAuthorDepth: 2, maxNodesPerProgram: 8, maxPromptBytes: 500_000, maxTotalPromptBytes: 1_000_000 }}
    />
    {fableFinal ? <MemoryTrellis memory={memory}
      idPrefix={solPrefix}
      prompt="Critique Fable and choose the strongest valid next ARC-AGI-3 action."
      role="sol"
      work="synthesize"
      instructions={`${renderMdx(SolPrompt, { transcript: prompt, proposal: JSON.stringify(fableFinal) })}\n\nCandidate addendum:\n${ctx.input.candidate.solAddendum || "None."}`}
      semanticRevision={ctx.input.candidate.id}
      agents={{ sol, fable, terra: fable, luna: sol }}
      outputs={outputs}
      maxConcurrency={2}
      limits={{ maxTotalAuthorTurns: 6, maxAuthorGenerations: 3, maxAuthorDepth: 2, maxNodesPerProgram: 8, maxPromptBytes: 500_000, maxTotalPromptBytes: 1_000_000 }}
    /> : null}
    {solFinal ? <Task id="arc-action" output={outputs.action}>{() => ({ content: actionText(solFinal), rawFinal: JSON.stringify(solFinal) })}</Task> : null}
  </Workflow>;
});
