# Trellis

Standalone optimization lab for Smithers' `Trellis` component. The first
target is ARC-AGI-3. The [turn workflow](arc3/workflow.test.tsx) starts with Fable, then asks Opus to review the plan. When both plans are cached, the next turn starts with Sol’s review. Terra makes the action decision.

## ARC-AGI-3

The harness pins the official evaluator as a submodule and exposes Trellis as
an OpenAI-compatible model endpoint. The official Python agent remains in
charge of frames, action validation, budgets, scorecards, and RHAE scoring.

```bash
git submodule update --init --recursive
bun install --frozen-lockfile
uv sync --project vendor/arc-agi-3-benchmarking
cp .env.example .env
bun run arc:gateway
# In a second terminal, also at the repository root
uv run --project vendor/arc-agi-3-benchmarking python arc3/run.py --sample-size 17 --seed smithers-trellis-v1
```

The official SDK automatically issues an anonymous ARC key when `ARC_API_KEY`
is omitted. The example samples 17 distinct games without replacement.
For a population of 25 games, the conservative p=0.5 approximation gives
a margin of about 15 percentage points for a binary result. RHAE scores can
exceed 1, so the report uses the observed scores for its t interval.

Raw manifests, official scorecard IDs, recordings, and reports go under
`results/`; secrets and local databases are ignored.

### Hindsight experiment

Every generated Trellis author/worker task is wrapped by the reusable local
`MemoryTrellis` composite. Recall is bounded to 2,048 tokens and fail-open;
successful-task retention is asynchronous. Memory is split between a shared
ARC strategy bank and an isolated per-game world-model bank. The prompts state
that recalled material is advisory and current-game evidence wins.

Run the same frozen manifest in three arms. Restart the gateway with the shown
mode before each arm so its health response records the active treatment.
Run the gateway in one terminal and the evaluator in the other, both from
the repository root.

```bash
TRELLIS_MEMORY_MODE=baseline bun run arc:gateway
uv run --project vendor/arc-agi-3-benchmarking python arc3/run.py --variant baseline --sample-size 17 --seed smithers-trellis-v1

TRELLIS_MEMORY_MODE=recall bun run arc:gateway
uv run --project vendor/arc-agi-3-benchmarking python arc3/run.py --variant recall --sample-size 17 --seed smithers-trellis-v1

TRELLIS_MEMORY_MODE=learn bun run arc:gateway
uv run --project vendor/arc-agi-3-benchmarking python arc3/run.py --variant learn --sample-size 17 --seed smithers-trellis-v1
```

Each scored run writes `results/<variant>/report.json`. With neither
`--variant` nor `TRELLIS_MEMORY_MODE` set, the default is
`results/learn/report.json`. Pass `--output-dir DIR` to `arc3/run.py` to
write `DIR/report.json` instead. Use the corresponding paths when comparing
two runs on the same games.

```bash
uv run --project vendor/arc-agi-3-benchmarking python arc3/compare.py results/baseline/report.json results/learn/report.json
```

`baseline` cannot read or write memory; `recall` reads but cannot contaminate
the bank; `learn` reads and retains completed task digests. Promotion requires
at least 17 identical paired games, a positive lower 95% bound on RHAE delta,
and regressions on no more than 25% of games. Point estimates never promote a
prompt, primer, skill, or harness refinement.

Before playing, the evaluator reads the gateway's `/health` and aborts when its
memory mode, candidate ID or concurrency settings differ from the run's.
Set the same `TRELLIS_CANDIDATE` file in both terminals and give each
candidate a unique ID. Regenerate baselines for harness v2, which routes
Sol's addendum to the reviewer even when the game plans are cached.

Prompts live in `prompts/*.mdx`. Deterministic unit and Smithers graph-extraction
tests cover policy isolation, prompt contracts, sampling, reports, and the
promotion gate. The official evaluator remains the end-to-end authority.

Each report gives the sample mean RHAE as the expected full-suite
score plus an observed 95% t interval with finite-population correction. It
also retains every per-game score, completed-level count, and action count.

## Tested behavior

For the game IDs `["a", "b", "c", "d", "e", "d"]`, a two-game sample with seed `seed` selects `["a", "e"]`. The seed `frozen` selects `["a", "c"]`. Repeated IDs do not add games to the population. Sampling every unique game gives a sampling margin of zero.

The [TypeScript sampler](arc3/sample.test.ts) and [Python runner](arc3/test_run.py)
choose the same games for a given seed. Sample at least one game. For example,
`["a", "b", "a"]` supports a sample of two games. Asking for three fails before
the runner writes a manifest. Both the manifest and the score report use two
as the population size.

For an exact batch, pass a comma-separated list to `--games`. The runner
keeps that order and rejects empty lists, duplicates and unknown game IDs.

The [memory policy tests](memory/policy.test.ts) check that `baseline` disables both recall and retention, `recall` reads without saving, and `learn` enables retention on completion. The [fuel tests](runtime/fuel.test.ts) check that splitting a grant preserves the total across the parent and its children.

Run the linked tests from the repository root after installing dependencies.

```sh
bun test arc3/sample.test.ts arc3/workflow.test.tsx runtime/fuel.test.ts runtime/settle.test.ts memory/policy.test.ts arc3/serialQueue.test.ts optimization/candidate.test.ts
uv run --frozen --project vendor/arc-agi-3-benchmarking python -m pytest -q arc3
```

If you change a linked test, update this page in the same change. [How Smithers checks the links](https://github.com/smithersai/action/blob/2c1ef951d3fdb397325333f7c3a26429e5a315af/docs/impact.md)

## Offline promotion benchmark

Run `bun run bench` to time the paired-score promotion decision alone. It
checks the mean, confidence bound, regression count and decision on synthetic
17-game and 25-game rounds. No gateway, model or game access is needed.
Each JSON line gives nine warm batch timings and their median in microseconds
per decision. Compare runs on the same machine and Bun version.
