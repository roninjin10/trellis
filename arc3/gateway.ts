import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadCandidate } from "../optimization/candidate";
import { createSerialQueue } from "./serialQueue";

const port = Number(process.env.PORT ?? 8787);
const cli = process.env.SMITHERS_CLI ?? "smithers";
const configuredMemoryMode = process.env.TRELLIS_MEMORY_MODE ?? "learn";
const candidate = loadCandidate(process.env.TRELLIS_CANDIDATE);
const enqueueTurn = createSerialQueue();

function exec(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cli, args, { cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (v) => out += v);
    child.stderr.on("data", (v) => err += v);
    child.on("close", (code) => code === 0 ? resolve(out) : reject(new Error(`${cli} ${args[0]} failed (${code}): ${err}`)));
  });
}

async function runTrellis(messages: unknown): Promise<string> {
  const requestId = randomUUID();
  const runId = `arc3-${requestId}`;
  const prompt = [
    "You are controlling one turn of ARC-AGI-3. Preserve and improve the world model in the transcript.",
    "The official evaluator executes only your final valid action.",
    JSON.stringify(messages),
  ].join("\n\n");
  const serialized = JSON.stringify(messages);
  const gameId = serialized.match(/TRELLIS_GAME_ID:([a-zA-Z0-9_-]+)/)?.[1] ?? "unknown";
  const memoryMode = configuredMemoryMode;
  const turnDir = mkdtempSync(join(tmpdir(), "trellis-arc3-turn-"));
  const promptPath = join(turnDir, "prompt.txt");
  writeFileSync(promptPath, prompt);
  try {
    await exec(["up", "arc3/workflow.tsx", "--run-id", runId, "--max-concurrency", "2", "--input", JSON.stringify({ promptPath, requestId, gameId, memoryMode, candidate }), "--no-report", "--no-post-failure"]);
    const raw = await exec(["output", runId, "arc-action", "--json"]);
    const row = JSON.parse(raw.slice(raw.indexOf("{")));
    return String(row.content ?? row.output?.content ?? "");
  } finally {
    rmSync(turnDir, { recursive: true, force: true });
  }
}

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/health") return Response.json({ ok: true, models: ["trellis-fable-sol"], memoryMode: configuredMemoryMode, candidate: candidate.id });
    if (url.pathname === "/v1/models") return Response.json({ object: "list", data: [{ id: "trellis-fable-sol", object: "model" }] });
    if (url.pathname !== "/v1/chat/completions" || req.method !== "POST") return new Response("not found", { status: 404 });
    try {
      const body = await req.json() as { messages?: unknown };
      const content = await enqueueTurn(() => runTrellis(body.messages ?? []));
      return Response.json({ id: `chatcmpl-${randomUUID()}`, object: "chat.completion", created: Math.floor(Date.now()/1000), model: "trellis-fable-sol", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
    } catch (error) {
      return Response.json({ error: { message: error instanceof Error ? error.message : String(error) } }, { status: 500 });
    }
  },
});
console.log(`Trellis ARC-AGI-3 gateway listening on http://127.0.0.1:${port}`);
