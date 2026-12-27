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


def test_report_manifest_snapshot_cannot_be_changed_by_a_later_run(tmp_path):
    manifest = {"sampleSize": 17, "seed": "frozen", "games": ["g1", "g2"]}
    report = {"sampleSeed": manifest["seed"], "manifest": manifest}
    report_path = tmp_path / "report.json"
    report_path.write_text(json.dumps(report))

    manifest["seed"] = "later-run"
    persisted = json.loads(report_path.read_text())
    assert persisted["manifest"]["seed"] == "frozen"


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
