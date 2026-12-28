import os
import sys
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import run
from run import ExitReason, assert_complete_run, build_manifest, configure_client_timeout, harden_swarm_startup, minimum_timeout_request, retry_network, select_games


def test_long_client_timeout_prevents_duplicate_gateway_retries():
    client = SimpleNamespace(timeout=600)
    previous = os.environ.get("TRELLIS_CLIENT_TIMEOUT_SECONDS")
    os.environ["TRELLIS_CLIENT_TIMEOUT_SECONDS"] = "1800"
    try:
        configure_client_timeout(client)
        assert client.timeout == 1800
    finally:
        if previous is None:
            os.environ.pop("TRELLIS_CLIENT_TIMEOUT_SECONDS", None)
        else:
            os.environ["TRELLIS_CLIENT_TIMEOUT_SECONDS"] = previous


def test_infrastructure_failure_invalidates_run():
    agents = [SimpleNamespace(game_id="bp35", exit_reason=ExitReason.API_ERROR)]
    try:
        assert_complete_run(agents)
    except RuntimeError as error:
        assert "bp35" in str(error)
    else:
        raise AssertionError("API failure should invalidate the scored run")


def test_normal_exit_is_accepted():
    assert_complete_run([SimpleNamespace(game_id="bp35", exit_reason=ExitReason.ACTION_BUDGET)])


def test_network_startup_is_retried_without_masking_success():
    calls = 0

    def eventually_succeeds():
        nonlocal calls
        calls += 1
        if calls < 3:
            from requests import ReadTimeout
            raise ReadTimeout("transient")
        return "ready"

    assert retry_network("test", eventually_succeeds, attempts=3, delay_seconds=0) == "ready"
    assert calls == 3


def test_half_built_arc_environment_is_retried(monkeypatch):
    attempts = iter([
        SimpleNamespace(info=None, observation_space=None),
        SimpleNamespace(info=SimpleNamespace(), observation_space=None),
        SimpleNamespace(info=SimpleNamespace(), observation_space=SimpleNamespace()),
    ])
    arcade = SimpleNamespace(make=lambda *_args, **_kwargs: next(attempts))
    swarm = SimpleNamespace(_arc=arcade, open_scorecard=lambda: "card")
    monkeypatch.setattr("run.time.sleep", lambda _seconds: None)
    harden_swarm_startup(swarm)
    assert swarm._arc.make("g1").info is not None


def test_arc_transport_raises_short_explicit_timeouts():
    seen = []

    def request(_self, _method, _url, **kwargs):
        seen.append(kwargs["timeout"])
        return "ok"

    wrapped = minimum_timeout_request(request, 30)
    assert wrapped(None, "GET", "https://three.arcprize.org", timeout=10) == "ok"
    assert seen == [30]


def gateway_health(monkeypatch, **health):
    monkeypatch.setenv("TRELLIS_PLANNING_CONCURRENCY", "2")
    monkeypatch.setenv("TRELLIS_ACTION_CONCURRENCY", "3")
    health = {"planningConcurrency": 2, "actionConcurrency": 3, **health}
    response = SimpleNamespace(raise_for_status=lambda: None, json=lambda: health)
    monkeypatch.setattr(run.requests, "get", lambda *_args, **_kwargs: response)


def test_matching_gateway_treatment_is_accepted(monkeypatch, tmp_path):
    candidate = tmp_path / "candidate.json"
    candidate.write_text(json.dumps({"id": "objects-v1"}))
    monkeypatch.setenv("TRELLIS_CANDIDATE", str(candidate))
    gateway_health(monkeypatch, memoryMode="recall", candidate="objects-v1")
    run.assert_gateway_treatment("recall")


@pytest.mark.parametrize("health", [
    {"memoryMode": "learn", "candidate": "baseline"},
    {"memoryMode": "recall", "candidate": "baseline", "actionConcurrency": 1},
    {"memoryMode": "recall", "candidate": "objects-v1"},
])
def test_gateway_treatment_mismatch_aborts_before_play(monkeypatch, health):
    monkeypatch.delenv("TRELLIS_CANDIDATE", raising=False)
    monkeypatch.setenv("TRELLIS_GATEWAY_KEY", "test")
    monkeypatch.setattr(run, "configure_arc_http_timeout", lambda: None)
    monkeypatch.setattr(run, "Arcade", lambda **_kwargs: pytest.fail("evaluator started"))
    monkeypatch.setattr(sys, "argv", ["run.py", "--variant", "recall"])
    gateway_health(monkeypatch, **health)
    with pytest.raises(RuntimeError, match="gateway treatment mismatch"):
        run.main()


def test_exact_batch_selection_preserves_the_frozen_order():
    assert select_games(["g1", "g2", "g3"], 17, "unused", "g3,g1") == ["g3", "g1"]


def test_seeded_sample_matches_typescript_with_repeated_ids():
    games = ["a", "b", "c", "d", "e", "d"]
    assert select_games(games, 2, "seed") == ["a", "e"]
    assert select_games(games, 2, "frozen") == ["a", "c"]


@pytest.mark.parametrize("size", [0, -1, 3])
def test_sample_size_is_bounded_by_distinct_games(size):
    with pytest.raises(ValueError, match="sample size exceeds available games"):
        select_games(["g2", "g1", "g2"], size, "seed")


@pytest.mark.parametrize(("requested", "message"), [
    ("g1, g1", "duplicates"),
    ("g1, g3", "unknown games: g3"),
    ("", "at least one game"),
    (", ", "at least one game"),
])
def test_invalid_exact_batch_is_rejected(requested, message):
    with pytest.raises(ValueError, match=message):
        select_games(["g1", "g2"], 2, "seed", requested)


@pytest.fixture
def duplicate_catalog(monkeypatch, tmp_path):
    environments = [SimpleNamespace(game_id=game) for game in ("g2", "g1", "g2")]
    monkeypatch.setattr(run, "Arcade", lambda **kwargs: SimpleNamespace(available_environments=environments))
    monkeypatch.setattr(run, "configure_arc_http_timeout", lambda: None)
    monkeypatch.setenv("TRELLIS_GATEWAY_KEY", "test")
    monkeypatch.delenv("TRELLIS_CANDIDATE", raising=False)
    output = tmp_path / "results"

    def launch(size, seed, *flags):
        monkeypatch.setattr(sys, "argv", [
            "run.py", "--output-dir", str(output), "--sample-size", str(size), "--seed", seed, *flags,
        ])
        run.main()

    return launch, output


def test_oversized_sample_aborts_before_writing_a_manifest(duplicate_catalog):
    launch, output = duplicate_catalog
    with pytest.raises(SystemExit, match="sample size exceeds available games"):
        launch(3, "frozen", "--dry-run")
    assert not output.exists()


def test_scored_report_keeps_the_distinct_population_and_original_manifest(duplicate_catalog, monkeypatch):
    launch, output = duplicate_catalog
    monkeypatch.setenv("TRELLIS_MEMORY_MODE", "learn")
    gateway_health(monkeypatch, memoryMode="learn", candidate="baseline")
    monkeypatch.setattr(run, "build_root_url", lambda: "http://localhost")

    def make_swarm(_url, games, **kwargs):
        assert games == ["g1", "g2"]
        rows = [{"id": game, "runs": [{"score": score}]} for game, score in zip(games, (0.25, 0.75))]
        scorecard = SimpleNamespace(model_dump=lambda **kwargs: {"environments": rows})
        return SimpleNamespace(agents=[], main=lambda: scorecard)

    monkeypatch.setattr(run, "Swarm", make_swarm)
    monkeypatch.setattr(run, "harden_swarm_startup", lambda swarm: swarm)
    launch(2, "frozen")
    manifest_path = output / "sample-manifest.json"
    original = json.loads(manifest_path.read_text())
    assert original["games"] == ["g1", "g2"]
    assert original["suiteSize"] == original["sampleSize"] == 2

    launch(1, "later-run", "--dry-run")
    assert json.loads(manifest_path.read_text())["seed"] == "later-run"
    report = json.loads((output / "report.json").read_text())
    assert report["manifest"] == original
    assert report["sampleSeed"] == "frozen"
    assert report["populationSize"] == report["sampleSize"] == 2
    assert report["observed95Interval"] == [0.5, 0.5]


def test_manifest_records_the_scored_harness(monkeypatch):
    monkeypatch.setenv("TRELLIS_MAX_ACTIONS", "6")
    monkeypatch.setenv("TRELLIS_PLANNING_CONCURRENCY", "2")
    monkeypatch.setenv("TRELLIS_ACTION_CONCURRENCY", "4")
    manifest = build_manifest(["g1", "g2"], ["g2"], "frozen", "learn")
    assert manifest["harness"] == {
        "version": "plan-once-split-queues-v2",
        "policy": "Fable and Opus plan once per game; Sol and Terra act on every turn",
        "maxActionsPerGame": 6,
        "planningConcurrency": 2,
        "actionConcurrency": 4,
        "candidate": "baseline",
        "arcHttpTimeoutSeconds": 120.0,
    }
