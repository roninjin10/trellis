# --selfimprove implementation spec (Phase 4)

Runs after a benchmark/eval pass. Turns Prime Agent's `/refine` idea (smallest
evidence-backed CRUD edit, immutable base prompts, recorded events, rollback)
into a statistically gated loop with per-level accountability.

## CLI

```sh
trellis run "<mission>" --benchmark <suite> --selfimprove   # observe → propose
trellis improve propose --from results/ledger.jsonl         # standalone propose
trellis improve sidecar <candidateId>                       # paired sidecar run
trellis improve promote <candidateId>                       # gate + promote/archive
trellis improve rollback <refinementId>                     # restore snapshot
trellis improve ls                                          # candidate/refinement ledger
```

## Improver agents (propose)

One improver per level/lane: fable, opus, sol, terra, luna, kimi-visual. Each
is the SAME model as its level, read-only, and receives exactly:

1. its level's ledger rows for the run (scores, gates, tokens, wallMs, exitReason);
2. the pipeline result (benchmark metric + per-task breakdown);
3. its level's hindsight bank digest;
4. its level's current harness state (prompt addenda, script templates, policy knobs).

Output contract (zod, strict): at most ONE candidate:

```ts
candidateV2 = {
  id, level: Role, lane?: "visual",
  kind: "prompt-addendum" | "template-patch" | "policy-change" | "fork",
  hypothesis: string,            // falsifiable, references ledger evidence rows
  edit: { target: string, patch: string },  // smallest relevant edit only
  expectedMetric: string,        // which ledger metric should move
}
```

Rules: base prompts immutable (addenda only); an improver may target its own
level or below, never above; `fork` = structural change to its level's
authoring contract, run as a full A/B sidecar.

## Sidecar (validate)

- Re-runs the SAME frozen manifest/seed with the candidate active for that
  level only. Memory banks are suffixed `-sidecar-<candidateId>` so recall
  works but retention cannot contaminate mainline banks (today's recall-arm
  discipline).
- Paired rows: `{taskId, baseline, candidate}` scores from the two runs.
- Concurrency: sidecars queue behind mainline benchmark runs; never share a
  scorecard with the mainline.

## Promote / archive (gate)

`refinementEvidence(rows, minimumCases)` from `memory/policy.ts` is the ONLY
promotion authority: n >= 17 paired cases (configurable per suite size), lower
95% bound > 0, regressions <= 25% of cases. Point estimates never promote.

- Promote: apply the edit to harness state, append a refinement event
  `{refinementId, candidateId, evidence, before, after}` to
  `optimization/refinements.jsonl`, snapshot before/after for rollback.
- Archive: keep the candidate + evidence with `rejected` status; improvers
  receive past rejections for their level so they stop re-proposing them.

## Attribution invariant

A candidate is credited only against its own level's metric AND the pipeline
metric; a level whose candidate improves its local score while the pipeline's
lower-95 bound goes negative is archived as `locally-overfit`.
