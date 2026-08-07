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


def test_rhae_interval_is_not_clamped_as_if_it_were_a_probability():
    scorecard = {
        "card_id": "card-efficient",
        "environments": [
            {"id": "g1", "runs": [{"score": 4.0, "levels_completed": 1, "actions": 8}]},
            {"id": "g2", "runs": [{"score": 0.0, "levels_completed": 0, "actions": 8}]},
        ],
    }
    report = estimate_report(scorecard, 25)
    assert report["estimatedFullSuiteScore"] == 2.0
    assert report["observed95Interval"][1] > 1.0
