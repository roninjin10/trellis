# Trellis v2 Phase 1 — what exists

Design of record: `docs/trellis-v2-design.html`. Gates: `bun test` (66 pass) and
`bun run typecheck` (clean) as of 2026-08-05.

## Shipped

- **`kit/`** — the only import an authored script may use. `Ladder.script(role, fn)`
  fixes the author level; `<Delegate>`, `<Research>`, `<Gate>`, `<Sequence>`,
  `<Parallel>` compile to seats. Ladder direction is structural: `delegateSeat()`
  returns the seat one level down and `<Delegate>` throws when a `taskClass` has no
  lane at that level. Every seat is auto-wrapped in `<Memory>`.
- **`validator/`** — typecheck, sandboxed static render (subprocess, no agents run),
  then source and graph lint. Eight fixtures cover accept and reject paths.
- **`runtime/`** — `admitAuthoredScript` (validate, one repair turn, write, launch
  detached child run, return an admission handle immediately), settlement bound to
  acceptance IDs with evidence that must exist, immutable fuel partitioning, and the
  `results/ledger.jsonl` row writer.
- **`cli.ts`** — `validate`, `run` (`--dry-run` stops after Fable's validated script),
  `ledger`.

## Seat wiring (verified 2026-08-05)

Every seat is a failover chain across the registered subscription fleet, seeded by
run id so one mission's chain is stable across renders while load still spreads
across missions. Measured: Fable/Opus resolve to 7 Claude accounts plus a stock
tail; Sol/Terra/Luna to 2 Codex accounts plus a tail.

- Kimi K3 visual lane runs through `OpenCodeAgent` with `kimi-for-coding/k3`. The
  registered `kimi-1` account is EMPTY (no auth, "LLM not set"); do not seat
  `KimiAgent` with it until an interactive `kimi login` re-registration happens.
- Luna is `CodexAgent` `gpt-5.6-luna` with `skipGitRepoCheck`.
- Pooling must never widen authority: `kit/fleet.ts` passes each seat's options
  (read-only vs workspace-write) to every rung, and account identity is applied
  last so a rung cannot be repointed at another subscription. Tested.

## Known constraints and upstream debt

1. **`fallbackAgents` is not in a release.** Trellis pins published `smthrs@0.33.0`;
   `fallbackAgents` exists only in the smithers working tree. `kit/fleet.ts` is a
   local equivalent built on the published `@smthrs/accounts` API. Replace its body
   with `fallbackAgents({ providers, models, agentOptions, seed })` once released —
   the seat contract is deliberately the same shape. Linking the source package is
   not an option here: it declares `workspace:*` deps that cannot resolve from this
   submodule.
2. **Agent preflight costs ~5s per chain rung** (`claude auth status` is given a 15s
   budget while `runDiagnostics` kills each check at 5s, so its cheap local
   credential fallback never runs). With fleet-sized chains this is minutes of
   preflight and it reproducibly broke detached admission upstream. Filed with
   evidence; fixing it needs a deliberate semantics decision upstream.
3. **Typecheck runs through `scripts/typecheck.ts`.** `tsc` also checks `.ts`
   sources imported from `node_modules`, and published `@smthrs/testing` does not
   typecheck standalone (optional `koffi` import, `.ts` import specifiers). The
   script drops node_modules diagnostics and fails on anything in our code. A
   tsconfig `paths` shim is NOT viable: Bun honors `paths` at runtime and would
   replace the real implementation.
4. **Static render is a subprocess and costs ~9s cold**, so pipeline tests pin a
   60s timeout. Bun's 5s default silently reported every case as
   `static_render_failed`, which reads like a validator bug rather than a harness limit.

## First full mission (2026-08-06)

Mission "Add a --version flag to the trellis CLI" ran the whole ladder for real:
Fable -> Opus -> Sol -> Terra, three child runs, all finished. The code works
(`bun cli.ts --version` and `-v` print `0.1.0` from package.json) and Opus's own
gates proved it, including an adversarial grep that fails if `cli.ts` hardcodes
the version. Authored scripts are under `missions/<id>/scripts/`.

Three settlement defects the mission exposed, all fixed with regression tests:

1. **Claims were searched for in the `inspect` payload**, which carries node
   metadata only and can never contain an output row. Every level scored 0 with
   "child run produced no terminal claim" on a fully green mission. Claims are now
   fetched per node with `output <runId> <nodeId> --json` (`fetchChildClaim`).
2. **Output rows are DB-shaped**, so `acceptance`/`evidence` arrive as JSON
   strings and failed schema validation verbatim. `extractClaim` rehydrates them.
3. **The verifier contradicted its own schema**: it ran `existsSync` on every
   locator although `evidenceSchema` admits `command`/`test` evidence whose
   locator is a command line. Verification is now kind-aware, and command
   evidence counts only when a gate in the same child run executed that exact
   command and exited 0 (`fetchPassedGateCommands`), so naming a command proves
   nothing by itself.

Open design gap (contract, not code): Terra cited prose locators like
`"terminal: bun cli.ts --version; status capture"` and labeled a git-diff command
as `artifact`. Settlement correctly refused them, so the mission scored 0 despite
good work. The kit contract and worker prompt now state the rule exactly — file
locators must be existing paths, command locators must match a gate command
character for character — and authors are told to give each criterion a citable
gate. Unverified: whether a fresh mission now settles above 0. That is the next
measurement, and it must come before any ledger score is treated as meaningful.

## Phase 2

Score ledger attribution per level, `trellis eval` over frozen manifests, then the
UI dogfood mission (`docs/mission-ui-dogfood.md`) and `--selfimprove`
(`docs/selfimprove-spec.md`). No mission has run end to end yet; the first honest
signal is a dry-run producing a validated authored script under `missions/`.
