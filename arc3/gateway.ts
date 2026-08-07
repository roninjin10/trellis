import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadCandidate } from "../optimization/candidate";
import { contentFromOutput, reviewFromOutput } from "./output";
import { createSerialQueue } from "./serialQueue";

const port = Number(process.env.PORT ?? 8787);
const cli = process.env.SMITHERS_CLI ?? "smithers";
const configuredMemoryMode = process.env.TRELLIS_MEMORY_MODE ?? "learn";
const candidate = loadCandidate(process.env.TRELLIS_CANDIDATE);
const planningConcurrency = Number(process.env.TRELLIS_PLANNING_CONCURRENCY ?? 2);
const actionConcurrency = Number(process.env.TRELLIS_ACTION_CONCURRENCY ?? process.env.TRELLIS_GATEWAY_CONCURRENCY ?? 3);
const enqueuePlanningTurn = createSerialQueue(planningConcurrency);
const enqueueActionTurn = createSerialQueue(actionConcurrency);
const gamePlans = new Map<string, { fable: ReturnType<typeof reviewFromOutput>; opus: ReturnType<typeof reviewFromOutput> }>();

function exec(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cli, args, { cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (v) => out += v);
    child.stderr.on("data", (v) => err += v);
    child.on("close", (code) => code === 0 ? resolve(out) : reject(new Error(`${cli} ${args[0]} failed (${code}): ${err}`)));
  });
}

function gameIdFromMessages(messages: unknown): string {
  return JSON.stringify(messages).match(/TRELLIS_GAME_ID:([a-zA-Z0-9_-]+)/)?.[1] ?? "unknown";
}

async function runTrellis(messages: unknown, gameId: string): Promise<string> {
  const requestId = randomUUID();
  const runId = `arc3-${requestId}`;
  const prompt = [
    "You are controlling one turn of ARC-AGI-3. Preserve and improve the world model in the transcript.",
    "The official evaluator executes only your final valid action.",
    JSON.stringify(messages),
  ].join("\n\n");
  const memoryMode = configuredMemoryMode;
  const plan = gamePlans.get(gameId);
  const turnDir = mkdtempSync(join(tmpdir(), "trellis-arc3-turn-"));
  const promptPath = join(turnDir, "prompt.txt");
  writeFileSync(promptPath, prompt);
  try {
    await exec(["up", "arc3/workflow.tsx", "--run-id", runId, "--max-concurrency", "2", "--input", JSON.stringify({
      promptPath,
      requestId,
      gameId,
      memoryMode,
      candidate,
      ...(plan ? { plannedFable: plan.fable, plannedOpus: plan.opus } : {}),
    }), "--no-report", "--no-post-failure"]);
    if (!plan) {
      const [fableRaw, opusRaw] = await Promise.all([
        exec(["output", runId, "fable-orchestrate", "--json"]),
        exec(["output", runId, "opus-orchestrate", "--json"]),
      ]);
      gamePlans.set(gameId, { fable: reviewFromOutput(fableRaw), opus: reviewFromOutput(opusRaw) });
    }
    const raw = await exec(["output", runId, "arc-action", "--json"]);
    return contentFromOutput(raw);
  } finally {
    rmSync(turnDir, { recursive: true, force: true });
  }
}

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/health") return Response.json({
      ok: true,
      models: ["trellis-fable-opus-sol-terra"],
      memoryMode: configuredMemoryMode,
      candidate: candidate.id,
      plannedGames: gamePlans.size,
      planningConcurrency,
      actionConcurrency,
    });
    if (url.pathname === "/v1/models") return Response.json({ object: "list", data: [{ id: "trellis-fable-opus-sol-terra", object: "model" }] });
    if (url.pathname !== "/v1/chat/completions" || req.method !== "POST") return new Response("not found", { status: 404 });
    try {
      const body = await req.json() as { messages?: unknown };
      const messages = body.messages ?? [];
      const gameId = gameIdFromMessages(messages);
      // Initial turns are expensive because they include Fable and Opus. Keep
      // those bounded to the known-good Claude subscriptions, while allowing
      // already-planned Sol/Terra turns to progress in their own queue instead
      // of waiting behind every other game's first turn.
      const enqueue = gamePlans.has(gameId) ? enqueueActionTurn : enqueuePlanningTurn;
      const content = await enqueue(() => runTrellis(messages, gameId));
      return Response.json({ id: `chatcmpl-${randomUUID()}`, object: "chat.completion", created: Math.floor(Date.now()/1000), model: "trellis-fable-opus-sol-terra", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
    } catch (error) {
      return Response.json({ error: { message: error instanceof Error ? error.message : String(error) } }, { status: 500 });
    }
  },
});
console.log(`Trellis Fable→Opus→Sol→Terra ARC-AGI-3 gateway listening on http://127.0.0.1:${port}`);
