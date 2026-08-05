# Trellis

Standalone optimization lab for Smithers' `Trellis` component. The first
target is ARC-AGI-3 using only Claude Fable 5 and GPT-5.6 Sol.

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
# another terminal
uv run python arc3/run.py --sample-size 17 --seed smithers-trellis-v1
```

The official SDK automatically issues an anonymous ARC key when `ARC_API_KEY`
is omitted. Seventeen games are sampled without replacement from the 25-game
public suite. Under the conservative p=0.5 finite-population
normal approximation, that estimates a suite-level percentage within about
15 percentage points at 95% confidence. The report also emits the observed
t-based interval for the bounded per-game RHAE scores.

Raw manifests, official scorecard IDs, recordings, and reports go under
`results/`; secrets and local databases are ignored.

`results/report.json` reports the sample mean RHAE as the expected full-suite
score plus an observed 95% t interval with finite-population correction. It
also retains every per-game score, completed-level count, and action count.
Trellis agent harnesses and optimization experiments for external benchmarks
