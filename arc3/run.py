#!/usr/bin/env python3
"""Run a deterministic subset through ARC's unmodified environment/scoring."""
import argparse, hashlib, json, math, os, sys
from pathlib import Path

from report import estimate_report

UPSTREAM = Path(__file__).parents[1] / "vendor" / "arc-agi-3-benchmarking"
sys.path.insert(0, str(UPSTREAM))
from benchmarking.agent import BenchmarkingAgent
from benchmarking.swarm import Swarm
from main import build_root_url
from arc_agi import Arcade, OperationMode

class TrellisAgent(BenchmarkingAgent):
    def _build_system_prompt(self):
        return f"{super()._build_system_prompt()}\n\nTRELLIS_GAME_ID:{self.game_id}"

    def _load_model_config(self):
        return (
            {"MAX_ACTIONS_BASELINE_MULTIPLIER": 5.0, "MAX_CONTEXT_LENGTH": 175000},
            {"sdk": "openai-python", "api": "chat_completions", "state": "manual_rolling"},
            {"base_url": os.getenv("TRELLIS_GATEWAY_URL", "http://127.0.0.1:8787/v1"), "api_key_env": "TRELLIS_GATEWAY_KEY"},
            {"model": "trellis-fable-sol", "max_completion_tokens": 128000},
            {},
        )

def sample(games, size, seed):
    ranked = sorted(set(games), key=lambda g: hashlib.sha256(f"{seed}\0{g}".encode()).hexdigest())
    return sorted(ranked[:size])

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--sample-size", type=int, default=int(os.getenv("TRELLIS_SAMPLE_SIZE", "17")))
    p.add_argument("--seed", default=os.getenv("TRELLIS_SAMPLE_SEED", "smithers-trellis-v1"))
    p.add_argument("--dry-run", action="store_true", help="resolve and persist the sample without playing")
    p.add_argument("--variant", choices=["baseline", "recall", "learn"], default=os.getenv("TRELLIS_MEMORY_MODE", "learn"))
    args = p.parse_args()
    os.environ.setdefault("TRELLIS_GATEWAY_KEY", "local-trellis")
    arcade = Arcade(operation_mode=OperationMode.ONLINE)
    games = [environment.game_id for environment in arcade.available_environments]
    if not games: raise SystemExit("The official ARC SDK returned no public games")
    if not 1 <= args.sample_size <= len(games): raise SystemExit("sample size exceeds available games")
    selected = sample(games, args.sample_size, args.seed)
    result_dir = Path("results") / args.variant
    result_dir.mkdir(parents=True, exist_ok=True)
    manifest = {"suiteSize": len(games), "sampleSize": len(selected), "seed": args.seed, "variant": args.variant, "games": selected, "officialCommit": "86d72170ce3155551712a9fafd290bab471d6eee"}
    (result_dir / "sample-manifest.json").write_text(json.dumps(manifest, indent=2)+"\n")
    if args.dry_run:
        print(json.dumps(manifest, indent=2))
        return
    swarm = Swarm(build_root_url(), selected, tags=["smithers", "trellis", "fable-sol", f"memory:{args.variant}", f"seed:{args.seed}"], config="trellis-fable-sol")
    swarm.agent_class = TrellisAgent
    scorecard = swarm.main()
    if scorecard:
        scorecard_payload = scorecard.model_dump(mode="json")
        (result_dir / "scorecard.json").write_text(json.dumps(scorecard_payload, indent=2)+"\n")
        report = estimate_report(scorecard_payload, len(games))
        report["sampleSeed"] = args.seed
        report["variant"] = args.variant
        report["sampleManifest"] = str(result_dir / "sample-manifest.json")
        (result_dir / "report.json").write_text(json.dumps(report, indent=2)+"\n")
        interval = report["observed95Interval"]
        print(f"Estimated full-suite ARC-AGI-3 score: {report['estimatedFullSuiteScore']:.1%}")
        if interval:
            print(f"Observed 95% interval: [{interval[0]:.1%}, {interval[1]:.1%}]")

if __name__ == "__main__": main()
