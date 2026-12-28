import pytest
from compare import compare

def report(scores): return {"games": [{"game": game, "score": score} for game, score in scores.items()]}

def test_rejects_different_manifests():
    with pytest.raises(ValueError, match="identical"): compare(report({"a": 0}), report({"b": 1}))

def test_rejects_underpowered_result():
    assert compare(report({str(i): 0.2 for i in range(10)}), report({str(i): 0.8 for i in range(10)}))["promote"] is False

def test_rejects_noisy_point_improvement():
    baseline = {str(i): 0.5 for i in range(20)}
    candidate = {str(i): (0.7 if i % 2 else 0.4) for i in range(20)}
    assert compare(report(baseline), report(candidate))["promote"] is False

def test_small_samples_use_the_t_critical_value():
    baseline = {str(i): 0.125 for i in range(17)}
    candidate = {**baseline, "0": 0.625, "1": 0.625, "2": 0.625, "3": 0.625, "4": 0.0}
    result = compare(report(baseline), report(candidate))
    assert result["lower95"] < 0
    assert result["promote"] is False

def test_promotes_consistent_paired_gain():
    baseline = {str(i): 0.3 for i in range(20)}
    candidate = {str(i): 0.6 for i in range(20)}
    assert compare(report(baseline), report(candidate))["promote"] is True


def test_pairs_distinct_scores_by_game_id_when_candidate_rows_are_reversed():
    baseline = {str(i): 0.25 + i / 128 for i in range(20)}
    candidate = {game: score + (-0.125 if int(game) < 5 else 0.5) for game, score in baseline.items()}
    candidate_report = report(candidate)
    ordered = compare(report(baseline), candidate_report)
    reversed_rows = compare(report(baseline), {"games": list(reversed(candidate_report["games"]))})
    assert ordered["pairedGames"] == 20
    assert ordered["meanDelta"] == 0.34375
    assert ordered["lower95"] > 0
    assert ordered["regressions"] == 5
    assert ordered["promote"] is True
    for field in ("pairedGames", "meanDelta", "lower95", "regressions", "promote"):
        assert reversed_rows[field] == ordered[field]


@pytest.mark.parametrize("regressions, promote", [(5, True), (6, False)])
def test_promotion_regression_limit(regressions, promote):
    baseline = {str(i): 0.5 for i in range(20)}
    candidate = {str(i): (0.375 if i < regressions else 1.0) for i in range(20)}
    result = compare(report(baseline), report(candidate))
    assert result["lower95"] > 0
    assert result["regressions"] == regressions
    assert result["promote"] is promote


@pytest.mark.parametrize("side", ["baseline", "candidate"])
def test_duplicate_game_cannot_replace_an_earlier_score(side):
    reports = {name: report({"a": 0.2, "b": 0.5}) for name in ("baseline", "candidate")}
    reports[side]["games"].append({"game": "a", "score": 1.0})
    with pytest.raises(ValueError, match=f"duplicate game in {side}: a"):
        compare(**reports)


@pytest.mark.parametrize("score", [float("nan"), float("inf"), float("-inf")])
def test_reject_nonfinite_scores_before_computing_deltas(score):
    with pytest.raises(ValueError, match="nonfinite score in candidate: a"):
        compare(report({"a": 0.25}), report({"a": score}))
