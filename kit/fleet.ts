import { createHash } from "node:crypto";
import { readAccounts } from "@smthrs/accounts";
import { ClaudeCodeAgent, CodexAgent, type AgentLike } from "smthrs";

/**
 * Builds a seat's failover chain across every registered subscription of one
 * provider, so a rate limit on any single account cannot stall a mission.
 *
 * This is `fallbackAgents()` from smthrs, reimplemented against the published
 * `@smthrs/accounts` API because Trellis pins released smthrs (0.33.0) and
 * `fallbackAgents` is not in a release yet. Replace the body with a direct
 * `fallbackAgents({ providers, models, agentOptions, seed })` call the moment
 * it ships; the seat contract here is deliberately the same shape.
 *
 * Two properties matter and are tested:
 *   - `options` reaches every rung, so pooling never widens a seat's authority
 *     (a read-only author must not come back workspace-writable);
 *   - ordering is a pure function of `seed` (the run id), so one run's chain is
 *     stable across renders and retries while load still spreads across runs.
 */
export type FleetProvider = "claude-code" | "codex";

export function seatFleet(opts: {
  provider: FleetProvider;
  model: string;
  seed: string;
  /** Narrowed at the seat layer; the agent constructors validate their own option shapes. */
  options?: Record<string, unknown>;
  fallback: AgentLike;
  env?: NodeJS.ProcessEnv;
}): AgentLike[] {
  const options = opts.options ?? {};
  let accounts: { label: string; provider: string; configDir?: string }[] = [];
  try {
    accounts = readAccounts(opts.env ?? process.env).accounts ?? [];
  } catch {
    // An unreadable registry means "no fleet available": degrade to the single
    // stock agent rather than failing a mission render.
    return [opts.fallback];
  }
  const rungs = accounts
    .filter((account) => account.provider === opts.provider && account.configDir)
    .map((account) => ({ account, rank: hash(`${opts.seed}\0${account.label}`) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .map(({ account }) =>
      opts.provider === "claude-code"
        ? new ClaudeCodeAgent({ ...options, configDir: account.configDir, model: opts.model, id: agentId(account.label) })
        : new CodexAgent({ skipGitRepoCheck: true, ...options, configDir: account.configDir, model: opts.model, id: agentId(account.label) }),
    );
  return [...rungs, opts.fallback];
}

/** Account identity is applied after caller options so a seat can never be repointed at another subscription. */
function agentId(label: string): string {
  return `smithers-account:${label}`;
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
