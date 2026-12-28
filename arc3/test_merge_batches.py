import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from merge_batches import merge_scorecards


def environment(game, score=0.0):
    return {"id": game, "score": score, "actions": 8, "levels_completed": 0, "completed": False, "level_count": 8, "runs": [{"score": score}]}


def test_merges_batches_in_frozen_manifest_order():
    merged = merge_scorecards([
        {"card_id": "card-2", "environments": [environment("g2")]},
        {"card_id": "card-1", "environments": [environment("g1", 0.5)]},
    ], ["g1", "g2"])
    assert [row["id"] for row in merged["environments"]] == ["g1", "g2"]
    assert merged["score"] == 0.25
    assert merged["card_ids"] == ["card-2", "card-1"]


def test_rejects_incomplete_coverage():
    try:
        merge_scorecards([{"card_id": "card-1", "environments": [environment("g1")]}], ["g1", "g2"])
    except ValueError as error:
        assert "missing=['g2']" in str(error)
    else:
        raise AssertionError("incomplete batches must not produce a report")


def test_rejects_a_manifest_that_weights_one_game_twice():
    try:
        merge_scorecards([{"environments": [environment("g1"), environment("g2", 1.0)]}],
                         ["g1", "g2", "g2"])
    except ValueError as error:
        assert "duplicate game in manifest" in str(error)
    else:
        raise AssertionError("a game cannot receive double weight")
