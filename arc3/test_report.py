from report import estimate_report


def test_report_uses_official_per_game_scores_and_fpc():
    scorecard = {
        "card_id": "card-1",
        "environments": [
            {"id": f"g{i}", "runs": [{"score": score, "levels_completed": i, "actions": 10}]}
            for i, score in enumerate([0.0, 0.25, 0.5, 0.75, 1.0] * 4)
        ],
    }
    report = estimate_report(scorecard, 25)
    assert report["sampleSize"] == 20
    assert report["estimatedFullSuiteScore"] == 0.5
    assert report["observed95Margin"] < 0.1
