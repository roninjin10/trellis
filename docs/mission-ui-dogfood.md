# Mission #1: Trellis builds the Trellis UI (dogfood)

First real mission through the Trellis v2 ladder, run after Phase-1 lands. It is
`taskClass: "ui"`, so Fable must route it down the Kimi K3 visual lane.

## Mission prompt (Fable input)

> Build the live Trellis v2 workflow UI at `.smithers/ui/trellis-v2.tsx`. It must
> show, for a selected mission run: the ladder with per-level status, every
> authored script (accepted/rejected, with the repair turn when one happened),
> settlement evidence per node, remaining author fuel, and score-ledger rows.
> Compose it exclusively from `smthrs/gateway-ui` (SimpleWorkflowDashboard,
> WorkflowUiShell, RunTree, RunEventLog, ApprovalPanel), `smthrs/ui` (Button,
> Card, Tabs, StatusPill, KpiStat, EmptyState), and `smthrs/gateway-react`
> hooks. Import only from `react` and those three subpaths.

## Verified seat wiring (2026-08-05 smoke tests)

- Kimi K3 orchestrator + specialists: `OpenCodeAgent({ model: "kimi-for-coding/k3" })`
  (`opencode run -m kimi-for-coding/k3` verified). The registered `kimi-1`
  account is EMPTY (no auth, no models) — do not seat `KimiAgent` with it until
  an interactive `kimi login` re-registration happens.
- Luna: `CodexAgent({ model: "gpt-5.6-luna" })` with `skipGitRepoCheck` outside
  git repos (verified via `codex exec --model gpt-5.6-luna --sandbox read-only`).
- Sol reviewer: `CodexAgent({ model: "gpt-5.6-sol" })` — independent non-Kimi
  settlement reviewer, read-only.

## Gates (deterministic, every one must pass)

1. `pnpm typecheck` (or the repo's scoped tsc invocation for `.smithers/ui`).
2. UI build: gateway `Bun.build` of the tsx entry succeeds.
3. Smoke: serve via `smithers ui --workflow trellis-v2 --no-autostart`-equivalent
   fixture run, drive headless Chromium, assert ladder + ledger panels render
   (use `waitUntil: "domcontentloaded"` + explicit selectors; never networkidle
   on a live-WebSocket page).

## Sol settlement rubric (0..1, each criterion cites evidence)

- `reuse`: composed from shipped components; no hand-rolled markup a shipped
  component covers (evidence: import list + grep).
- `live`: panels update from `useGatewayRunEvents`/`useGatewayNodeOutput`
  (unwrap `.data.row`; events at `frame.payload.event`) without manual refresh
  (evidence: hook usage + smoke-test assertion).
- `scripts-visible`: authored script text + validation verdict + repair diff
  reachable per level (evidence: screenshot/selector).
- `evidence-visible`: settlement citations clickable per node (evidence:
  selector).
- `fuel-visible`: remaining vs granted author turns rendered from trusted task
  metadata, selected-run truth, not next-launch controls (evidence: selector).

Score = mean of criteria; mission ledger row `pipelineScore` = rubric score;
promotion of any harness change arising from this mission still goes through
`refinementEvidence` — a nice-looking UI is never evidence by itself.

## Known constraints for the run

- gateway-react hook shapes are gotcha-heavy (see dev-gotchas: approvals array
  is `.data` directly, `submitApproval` needs nested `decision`, per-item hooks
  are illegal) — the Kimi specialists' prompts must include these contracts.
- The UI file must start with `/** @jsxImportSource react */` and end with
  `createGatewayReactRoot(<App/>)`.
