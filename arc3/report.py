"""Turn an official ARC scorecard into a finite-population estimate."""
from __future__ import annotations

import math
from statistics import mean, stdev
from typing import Any


# Two-sided 95% t critical values for df 1..30. Larger samples reuse df 30,
# which is slightly conservative.
T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365,
       2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131,
       2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069,
       2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042]


def t_critical_95(df: int) -> float:
    return T95[min(df, 30) - 1]


def game_scores(scorecard: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for environment in scorecard.get("environments", []):
        runs = environment.get("runs") or []
        if not runs:
            continue
        run = runs[-1]
        rows.append({
            "game": environment["id"],
            "score": float(run["score"]),
            "levelsCompleted": int(run.get("levels_completed", 0)),
            "actions": int(run.get("actions", 0)),
            "completed": bool(run.get("completed", False)),
        })
    return rows


def estimate_report(scorecard: dict[str, Any], population_size: int) -> dict[str, Any]:
    rows = game_scores(scorecard)
    values = [row["score"] for row in rows]
    if not values:
        raise ValueError("scorecard contains no scored games")
    estimate = mean(values)
    if len(values) == 1 or len(values) >= population_size:
        margin = 0.0 if len(values) >= population_size else None
    else:
        critical = t_critical_95(len(values) - 1)
        fpc = math.sqrt((population_size - len(values)) / (population_size - 1))
        margin = critical * stdev(values) / math.sqrt(len(values)) * fpc
    lower = None if margin is None else max(0.0, estimate - margin)
    # Official RHAE is an efficiency score, not a probability: solving a level
    # in fewer actions than its baseline can produce values greater than 1.
    # Keep the natural zero floor, but never clamp the upper interval to 1.
    upper = None if margin is None else estimate + margin
    return {
        "benchmark": "ARC-AGI-3",
        "metric": "RHAE",
        "scorecardId": scorecard.get("card_id"),
        "populationSize": population_size,
        "sampleSize": len(values),
        "estimatedFullSuiteScore": estimate,
        "observed95Interval": None if margin is None else [lower, upper],
        "observed95Margin": margin,
        "games": rows,
    }
