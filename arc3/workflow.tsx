/** @jsxImportSource smthrs */
import { AnthropicAgent, Memory, Task, createSmithers, renderMdx, type AgentLike } from "smthrs";
import { z } from "zod/v4";
import { readFileSync } from "node:fs";
import { MEMORY_MODES, arcMemoryPolicy } from "../memory/policy";
import FablePrompt from "../prompts/arc3-fable.mdx";
import OpusPrompt from "../prompts/arc3-opus.mdx";
import SolReviewPrompt from "../prompts/arc3-sol-review.mdx";
import TerraFinalPrompt from "../prompts/arc3-terra-final.mdx";
import { candidateSchema } from "../optimization/candidate";
import { seatSpec, type Seat } from "../kit/seats";

const review = z.object({ analysis: z.string(), recommendedAction: z.string() });
const input = z.object({
  promptPath: z.string().min(1),
  requestId: z.string().min(1),
  gameId: z.string().min(1),
  memoryMode: z.enum(MEMORY_MODES).default("learn"),
  candidate: candidateSchema,
  plannedFable: review.optional(),
  plannedOpus: review.optional(),
});
const action = z.object({ content: z.string(), rawFinal: z.string() });
const { Workflow, smithers, outputs } = createSmithers({ input, review, action });

/** The first embedded `{"actions": ...}` object, whatever its whitespace or surrounding text. */
function structuredAction(text: string): string | undefined {
  for (const match of text.matchAll(/\{\s*"actions"\s*:/g)) {
    let depth = 1, quoted = false;
    for (let i = match.index + match[0].length; i < text.length; i++) {
      const c = text[i];
      if (quoted && c === "\\") i++;
      else if (c === '"') quoted = !quoted;
      else if (!quoted && c === "{") depth++;
      else if (!quoted && c === "}" && --depth === 0) {
        const json = text.slice(match.index, i + 1);
        try {
          if (Array.isArray(JSON.parse(json).actions)) return json;
        } catch { /* A later candidate may still be valid. */ }
        break;
      }
    }
  }
  return undefined;
}

export function actionText(value: unknown): string {
  const text = JSON.stringify(value);
  const raw = typeof value === "string" ? value : text;
  const structured = structuredAction(raw) ?? structuredAction(raw.replaceAll('\\"', '"'));
  if (structured) return structured;
  const legacy = text.match(/(?:RESET|ACTION\d+)(?:\s+\d+\s+\d+)?/gi)?.at(-1);
  if (!legacy) throw new Error("Trellis final did not contain a valid ARC action");
  return legacy.toUpperCase();
}

function arcSeat(seat: Seat, seed: string): AgentLike | AgentLike[] {
  const subscriptionPool = seatSpec(seat, seed).agent;
  let pool = Array.isArray(subscriptionPool) ? subscriptionPool : [subscriptionPool];
  if (seat === "fable" || seat === "opus") {
    const allowed = new Set(
      (process.env.TRELLIS_CLAUDE_ACCOUNTS ?? "")
        .split(",")
        .map((label) => label.trim())
        .filter(Boolean)
        .map((label) => `smithers-account:${label}`),
    );
    if (allowed.size > 0) {
      const filtered = pool.filter((agent) => allowed.has(String((agent as { id?: unknown }).id ?? "")));
      if (filtered.length === 0) throw new Error(`TRELLIS_CLAUDE_ACCOUNTS matched no registered ${seat} accounts`);
      pool = filtered;
    }
  }
  if (process.env.TRELLIS_CLAUDE_API_FIRST !== "1" || (seat !== "fable" && seat !== "opus")) return pool;
  const model = seat === "fable" ? "claude-fable-5" : "claude-opus-5";
  // The subscription accounts can share one exhausted organization window.
  // For benchmark campaigns, an explicit env flag opts into the same model via
  // Anthropic's in-process API first, avoiding minutes of doomed CLI preflights.
  return [new AnthropicAgent({ model }), ...pool];
}

export default smithers((ctx) => {
  const prompt = readFileSync(ctx.input.promptPath, "utf8");
  // Fable and Opus plan once per game. The gateway carries their accepted
  // plans into later action turns, where only the Sol→Terra control loop runs.
  const fableFinal = ctx.input.plannedFable ?? ctx.outputMaybe(outputs.review, { nodeId: "fable-orchestrate" });
  const opusFinal = ctx.input.plannedOpus ?? ctx.outputMaybe(outputs.review, { nodeId: "opus-orchestrate" });
  const solReview = ctx.outputMaybe(outputs.review, { nodeId: "sol-review" });
  const terraDecision = ctx.outputMaybe(outputs.action, { nodeId: "terra-decision" });
  const memory = arcMemoryPolicy(ctx.input.gameId, ctx.input.memoryMode);
  // ARC previously bypassed Trellis seat wiring and instantiated one default
  // Claude login per author. That made every benchmark depend on whichever
  // global profile happened to be active, ignoring all registered accounts.
  // Resolve the same run-seeded failover pools used by the v2 ladder so quota
  // and auth failures move to the next account without invalidating a game.
  const fable = arcSeat("fable", ctx.input.requestId);
  const opus = arcSeat("opus", ctx.input.requestId);
  const sol = arcSeat("sol", ctx.input.requestId);
  const terra = arcSeat("terra", ctx.input.requestId);
  return <Workflow name="trellis-arc-agi-3-turn">
    {!fableFinal ? <Memory {...memory}><Task id="fable-orchestrate" output={outputs.review} agent={fable}>
      {`${renderMdx(FablePrompt, { transcript: prompt })}\n\nYou may use bounded Smithers scripts for additional analysis. Never modify the scored harness.\nCandidate addendum:\n${ctx.input.candidate.fableAddendum || "None."}`}
    </Task></Memory> : null}
    {fableFinal && !opusFinal ? <Memory {...memory}><Task id="opus-orchestrate" output={outputs.review} agent={opus}>
      {renderMdx(OpusPrompt, { transcript: prompt, fable: JSON.stringify(fableFinal) })}
    </Task></Memory> : null}
    {opusFinal ? <Memory {...memory}><Task id="sol-review" output={outputs.review} agent={sol} allowTools={[]}>
      {`${renderMdx(SolReviewPrompt, { transcript: prompt, fable: JSON.stringify(fableFinal), opus: JSON.stringify(opusFinal) })}\n\nCandidate addendum:\n${ctx.input.candidate.solAddendum || "None."}`}
    </Task></Memory> : null}
    {solReview ? <Memory {...memory}><Task id="terra-decision" output={outputs.action} agent={terra} allowTools={[]}>
      {renderMdx(TerraFinalPrompt, { transcript: prompt, fable: JSON.stringify(fableFinal), opus: JSON.stringify(opusFinal), sol: JSON.stringify(solReview) })}
    </Task></Memory> : null}
    {terraDecision ? <Task id="arc-action" output={outputs.action}>{() => {
      return { content: actionText(terraDecision.content), rawFinal: JSON.stringify(terraDecision) };
    }}</Task> : null}
  </Workflow>;
});
