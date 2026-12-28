#!/usr/bin/env python3
"""Compare paired ARC variants; never promote a harness from point estimates alone."""
import argparse, json, math
from pathlib import Path
from statistics import mean, stdev

if __package__:
    from .report import t_critical_95
else:
    from report import t_critical_95


def scores_by_game(report: dict, side: str) -> dict[str, float]:
    scores = {}
    for row in report["games"]:
        game = row["game"]
        if game in scores:
            raise ValueError(f"duplicate game in {side}: {game}")
        score = float(row["score"])
        if not math.isfinite(score):
            raise ValueError(f"nonfinite score in {side}: {game}")
        scores[game] = score
    return scores


def compare(baseline: dict, candidate: dict, minimum_games: int = 17) -> dict:
    left = scores_by_game(baseline, "baseline")
    right = scores_by_game(candidate, "candidate")
    games = sorted(left.keys() & right.keys())
    if set(left) != set(right): raise ValueError("variant reports must contain the identical game manifest")
    deltas = [right[game] - left[game] for game in games]
    delta = mean(deltas) if deltas else 0.0
    lower = None if len(deltas) < 2 else delta - t_critical_95(len(deltas) - 1) * stdev(deltas) / math.sqrt(len(deltas))
    regressions = sum(value < 0 for value in deltas)
    promote = len(games) >= minimum_games and lower is not None and lower > 0 and regressions / len(games) <= 0.25
    return {"pairedGames": len(games), "meanDelta": delta, "lower95": lower, "regressions": regressions, "promote": promote,
            "reason": "paired evidence clears the promotion gate" if promote else "improvement is not yet reliable"}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--output", type=Path, default=Path("results/comparison.json"))
    args = parser.parse_args()
    result = compare(json.loads(args.baseline.read_text()), json.loads(args.candidate.read_text()))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))

if __name__ == "__main__": main()
