#!/usr/bin/env python3
"""Run a deterministic subset through ARC's unmodified environment/scoring."""
import argparse, hashlib, json, math, os, sys
from pathlib import Path

from report import estimate_report

UPSTREAM = Path(__file__).parents[1] / "vendor" / "arc-agi-3-benchmarking"
sys.path.insert(0, str(UPSTREAM))
from benchmarking.agent import BenchmarkingAgent
from benchmarking.swarm import Swarm
from main import build_root_url, fetch_available_games

class TrellisAgent(BenchmarkingAgent):
    def _load_model_config(self):
        return (
            {"MAX_ACTIONS_BASELINE_MULTIPLIER": 5.0, "MAX_CONTEXT_LENGTH": 175000},
            {"sdk": "openai-python", "api": "chat_completions", "state": "manual_rolling"},
            {"base_url": os.getenv("TRELLIS_GATEWAY_URL", "http://127.0.0.1:8787/v1"), "api_key_env": "TRELLIS_GATEWAY_KEY"},
            {"model": "trellis-fable-sol", "max_completion_tokens": 128000},
            {},
        )

def sample(games, size, seed):
    return sorted(games, key=lambda g: hashlib.sha256(f"{seed}\0{g}".encode()).hexdigest())[:size]

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--sample-size", type=int, default=int(os.getenv("TRELLIS_SAMPLE_SIZE", "17")))
    p.add_argument("--seed", default=os.getenv("TRELLIS_SAMPLE_SEED", "smithers-trellis-v1"))
    args = p.parse_args()
    os.environ.setdefault("TRELLIS_GATEWAY_KEY", "local-trellis")
    games = fetch_available_games(build_root_url())
    if not games: raise SystemExit("No ARC games available; set a valid ARC_API_KEY")
    if not 1 <= args.sample_size <= len(games): raise SystemExit("sample size exceeds available games")
    selected = sample(games, args.sample_size, args.seed)
    Path("results").mkdir(exist_ok=True)
    manifest = {"suiteSize": len(games), "sampleSize": len(selected), "seed": args.seed, "games": selected, "officialCommit": "86d72170ce3155551712a9fafd290bab471d6eee"}
    Path("results/sample-manifest.json").write_text(json.dumps(manifest, indent=2)+"\n")
    swarm = Swarm(build_root_url(), selected, tags=["smithers", "trellis", "fable-sol", f"seed:{args.seed}"], config="trellis-fable-sol")
    swarm.agent_class = TrellisAgent
    scorecard = swarm.main()
    if scorecard:
        scorecard_payload = scorecard.model_dump(mode="json")
        Path("results/scorecard.json").write_text(json.dumps(scorecard_payload, indent=2)+"\n")
        report = estimate_report(scorecard_payload, len(games))
        report["sampleSeed"] = args.seed
        report["sampleManifest"] = "results/sample-manifest.json"
        Path("results/report.json").write_text(json.dumps(report, indent=2)+"\n")
        interval = report["observed95Interval"]
        print(f"Estimated full-suite ARC-AGI-3 score: {report['estimatedFullSuiteScore']:.1%}")
        if interval:
            print(f"Observed 95% interval: [{interval[0]:.1%}, {interval[1]:.1%}]")

if __name__ == "__main__": main()
