import { ClaudeCodeAgent, CodexAgent, OpenCodeAgent, type AgentLike } from "smthrs";
import { seatFleet } from "./fleet";

export const AUTHOR_ROLES = ["fable", "opus", "sol", "kimi"] as const;
export type AuthorRole = (typeof AUTHOR_ROLES)[number];

export const SEATS = ["fable", "opus", "sol", "terra", "luna", "kimi", "kimi-specialist"] as const;
export type Seat = (typeof SEATS)[number];

export const VISUAL_TASK_CLASSES = ["ui", "3d", "tui", "design"] as const;
export type VisualTaskClass = (typeof VISUAL_TASK_CLASSES)[number];
export type TaskClass = "general" | VisualTaskClass;

export function isVisualTaskClass(taskClass: string | undefined): taskClass is VisualTaskClass {
  return (VISUAL_TASK_CLASSES as readonly string[]).includes(taskClass ?? "");
}

const CLAUDE_READ_ONLY_TOOLS = ["Read", "Glob", "Grep", "WebFetch", "WebSearch"];
export const KIMI_MODEL = "kimi-for-coding/k3";

export type SeatSpec = { seat: Seat; agent: AgentLike | AgentLike[]; allowTools?: string[]; writable: boolean };

/**
 * Every seat is a failover chain across the registered subscription fleet, not
 * one account, so a rate limit on any single subscription cannot stall a
 * mission. `agentOptions` carries the seat's authority into every pooled rung:
 * without it a pooled author would come back workspace-writable and quietly
 * break the rule that only Terra and Kimi specialists may edit the workspace.
 *
 * `seed` must be the run id. A bare `fallbackAgents()` reshuffles on every
 * render frame, which blurs the engine's per-rung quota tracking; seeding by
 * run keeps one mission's chain stable across renders and retries while still
 * spreading load across missions.
 */
function claudePool(model: string, seed: string): AgentLike[] {
  return seatFleet({
    provider: "claude-code",
    model,
    seed,
    options: { tools: CLAUDE_READ_ONLY_TOOLS },
    fallback: new ClaudeCodeAgent({ model, tools: CLAUDE_READ_ONLY_TOOLS }),
  });
}

function codexPool(
  model: string,
  sandbox: "read-only" | "workspace-write",
  seed: string,
  config?: Record<string, string | number | boolean | object | null>,
): AgentLike[] {
  const options = { sandbox, skipGitRepoCheck: true, ...(config ? { config } : {}) };
  return seatFleet({ provider: "codex", model, seed, options, fallback: new CodexAgent({ model, ...options }) });
}

export function seatSpec(seat: Seat, seed = "trellis"): SeatSpec {
  switch (seat) {
    case "fable":
      return { seat, agent: claudePool("claude-fable-5", seed), writable: false };
    case "opus":
      return { seat, agent: claudePool("claude-opus-5", seed), writable: false };
    case "sol":
      return { seat, agent: codexPool("gpt-5.6-sol", "read-only", seed), writable: false };
    case "terra":
      return { seat, agent: codexPool("gpt-5.6-terra", "workspace-write", seed), writable: true };
    case "luna":
      return { seat, agent: codexPool("gpt-5.6-luna", "read-only", seed, { tools: { web_search: true } }), writable: false };
    // The visual lane runs on Moonshot via OpenCode, a provider with its own
    // rate limit, so the Claude pool is a genuine spare rather than a rung
    // sharing the exhausted limit. Reviewers stay non-Kimi regardless.
    case "kimi":
      return {
        seat,
        agent: [new OpenCodeAgent({ model: KIMI_MODEL, agentName: "plan" }), ...claudePool("claude-opus-5", seed)],
        writable: false,
      };
    case "kimi-specialist":
      return { seat, agent: new OpenCodeAgent({ model: KIMI_MODEL }), writable: true };
  }
}

/** Structural ladder direction: the seat a <Delegate> authored at `author` compiles to. */
export function delegateSeat(author: AuthorRole, taskClass?: string): Seat | null {
  const visual = isVisualTaskClass(taskClass);
  switch (author) {
    case "fable":
      return visual ? "kimi" : "opus";
    case "opus":
      return visual ? "kimi" : "sol";
    case "sol":
      return visual ? null : "terra";
    case "kimi":
      return "kimi-specialist";
  }
}

export function seatLane(seat: Seat): "general" | "visual" {
  return seat === "kimi" || seat === "kimi-specialist" ? "visual" : "general";
}

export function seatWritable(seat: Seat): boolean {
  return seat === "terra" || seat === "kimi-specialist";
}
