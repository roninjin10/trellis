#!/usr/bin/env python3
"""Merge recoverable official ARC scorecard batches for one frozen sample."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from statistics import mean

from report import estimate_report


def merge_scorecards(payloads: list[dict], expected_games: list[str]) -> dict:
    expected = set(expected_games)
    if len(expected) != len(expected_games):
        raise ValueError("duplicate game in manifest")
    by_game: dict[str, dict] = {}
    card_ids: list[str] = []
    for payload in payloads:
        card_id = payload.get("card_id")
        if card_id:
            card_ids.append(card_id)
        for environment in payload.get("environments", []):
            game_id = environment["id"]
            if game_id in by_game:
                raise ValueError(f"duplicate scored game: {game_id}")
            by_game[game_id] = environment
    missing = [game for game in expected_games if game not in by_game]
    extra = sorted(set(by_game) - expected)
    if missing or extra:
        raise ValueError(f"scorecard coverage mismatch: missing={missing}, extra={extra}")
    environments = [by_game[game] for game in expected_games]
    return {
        "card_id": None,
        "card_ids": card_ids,
        "score": mean(float(environment.get("score", 0)) for environment in environments),
        "environments": environments,
        "total_environments": len(environments),
        "total_environments_completed": sum(bool(environment.get("completed")) for environment in environments),
        "total_levels": sum(int(environment.get("level_count", 0)) for environment in environments),
        "total_levels_completed": sum(int(environment.get("levels_completed", 0)) for environment in environments),
        "total_actions": sum(int(environment.get("actions", 0)) for environment in environments),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    manifest = json.loads((args.root / "sample-manifest.json").read_text())
    paths = sorted((args.root / "batches").glob("*/scorecard.json"))
    if not paths:
        raise SystemExit("no completed batch scorecards found")
    payload = merge_scorecards([json.loads(path.read_text()) for path in paths], manifest["games"])
    (args.root / "scorecard.json").write_text(json.dumps(payload, indent=2) + "\n")
    report = estimate_report(payload, manifest["suiteSize"])
    report["scorecardIds"] = payload["card_ids"]
    report["sampleSeed"] = manifest["seed"]
    report["variant"] = manifest["variant"]
    report["sampleManifest"] = str(args.root / "sample-manifest.json")
    report["manifest"] = manifest
    (args.root / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(f"Merged {len(paths)} scorecards across {len(payload['environments'])} games")
    print(f"Estimated full-suite ARC-AGI-3 score: {report['estimatedFullSuiteScore']:.1%}")


if __name__ == "__main__":
    main()
