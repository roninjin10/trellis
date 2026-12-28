#!/usr/bin/env python3
"""Run a deterministic subset through ARC's unmodified environment/scoring."""
import argparse, hashlib, json, math, os, sys, time
from pathlib import Path
import requests

from report import estimate_report

UPSTREAM = Path(__file__).parents[1] / "vendor" / "arc-agi-3-benchmarking"
sys.path.insert(0, str(UPSTREAM))
from benchmarking.agent import BenchmarkingAgent
from benchmarking.base import ExitReason
from benchmarking.swarm import Swarm
from main import build_root_url
from arc_agi import Arcade, OperationMode

def configure_client_timeout(client):
    client.timeout = float(os.getenv("TRELLIS_CLIENT_TIMEOUT_SECONDS", "3600"))

def minimum_timeout_request(request_method, minimum_seconds):
    def request(self, method, url, **kwargs):
        timeout = kwargs.get("timeout")
        if isinstance(timeout, (int, float)) and timeout < minimum_seconds:
            kwargs["timeout"] = minimum_seconds
        return request_method(self, method, url, **kwargs)
    return request

def configure_arc_http_timeout():
    minimum = float(os.getenv("TRELLIS_ARC_HTTP_TIMEOUT_SECONDS", "120"))
    current = requests.sessions.Session.request
    if getattr(current, "_trellis_arc_timeout", None) == minimum:
        return
    wrapped = minimum_timeout_request(current, minimum)
    wrapped._trellis_arc_timeout = minimum
    requests.sessions.Session.request = wrapped

def retry_network(label, operation, attempts=4, delay_seconds=2):
    for attempt in range(1, attempts + 1):
        try:
            return operation()
        except (requests.RequestException, TimeoutError):
            if attempt == attempts:
                raise
            print(f"{label} failed ({attempt}/{attempts}); retrying", file=sys.stderr)
            time.sleep(delay_seconds * attempt)

def harden_swarm_startup(swarm):
    original_make = swarm._arc.make
    original_open_scorecard = swarm.open_scorecard

    def make_environment(game_id, *args, **kwargs):
        def create():
            environment = original_make(game_id, *args, **kwargs)
            # arc_agi currently logs metadata request failures and returns a
            # half-built wrapper instead of raising. Convert that state into a
            # retryable error before BenchmarkingAgent dereferences `.info`.
            if getattr(environment, "info", None) is None:
                raise requests.RequestException(f"ARC returned no metadata for {game_id}")
            if getattr(environment, "observation_space", None) is None:
                raise requests.RequestException(f"ARC reset returned no initial frame for {game_id}")
            return environment
        return retry_network(f"ARC environment {game_id}", create)

    swarm._arc.make = make_environment
    swarm.open_scorecard = lambda: retry_network("ARC scorecard creation", original_open_scorecard)
    return swarm

class TrellisAgent(BenchmarkingAgent):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # Upstream loops while action_counter <= MAX_ACTIONS; subtract one so
        # TRELLIS_MAX_ACTIONS is the exact number operators requested.
        requested_actions = max(1, int(os.getenv("TRELLIS_MAX_ACTIONS", "8")))
        self.MAX_ACTIONS = min(self.MAX_ACTIONS, requested_actions - 1)
        # A Smithers turn is a four-agent workflow. Its bounded gateway queue
        # can legitimately exceed the OpenAI SDK's ten-minute read timeout.
        # A long client deadline prevents retries from duplicating live turns.
        configure_client_timeout(self._client)
    def _build_system_prompt(self):
        return f"{super()._build_system_prompt()}\n\nTRELLIS_GAME_ID:{self.game_id}"

    def _load_model_config(self):
        return (
            {"MAX_ACTIONS_BASELINE_MULTIPLIER": 5.0, "MAX_CONTEXT_LENGTH": 175000},
            {"sdk": "openai-python", "api": "chat_completions", "state": "manual_rolling"},
            {"base_url": os.getenv("TRELLIS_GATEWAY_URL", "http://127.0.0.1:8787/v1"), "api_key_env": "TRELLIS_GATEWAY_KEY"},
            {"model": "trellis-fable-opus-sol-terra", "max_completion_tokens": 128000},
            {},
        )

def sample(games, size, seed):
    population = set(games)
    if not 1 <= size <= len(population):
        raise ValueError("sample size exceeds available games")
    ranked = sorted(population, key=lambda g: hashlib.sha256(f"{seed}\0{g}".encode()).hexdigest())
    return sorted(ranked[:size])

def select_games(games, size, seed, requested=None):
    if requested is None:
        return sample(games, size, seed)
    selected = [game.strip() for game in requested.split(",") if game.strip()]
    if not selected:
        raise ValueError("--games must include at least one game")
    if len(selected) != len(set(selected)):
        raise ValueError("--games contains duplicates")
    missing = sorted(set(selected) - set(games))
    if missing:
        raise ValueError(f"unknown games: {', '.join(missing)}")
    return selected

def build_manifest(games, selected, seed, variant):
    return {
        "suiteSize": len(set(games)),
        "sampleSize": len(selected),
        "seed": seed,
        "variant": variant,
        "games": selected,
        "officialCommit": "86d72170ce3155551712a9fafd290bab471d6eee",
        "harness": harness_settings(),
    }

def harness_settings():
    return {
        "version": "plan-once-split-queues-v2",
        "policy": "Fable and Opus plan once per game; Sol and Terra act on every turn",
        "maxActionsPerGame": max(1, int(os.getenv("TRELLIS_MAX_ACTIONS", "8"))),
        "planningConcurrency": max(1, int(os.getenv("TRELLIS_PLANNING_CONCURRENCY", "2"))),
        "actionConcurrency": max(1, int(os.getenv("TRELLIS_ACTION_CONCURRENCY", os.getenv("TRELLIS_GATEWAY_CONCURRENCY", "3")))),
        "candidate": os.getenv("TRELLIS_CANDIDATE") or "baseline",
        "arcHttpTimeoutSeconds": float(os.getenv("TRELLIS_ARC_HTTP_TIMEOUT_SECONDS", "120")),
    }

def assert_complete_run(agents):
    invalid_reasons = {ExitReason.API_ERROR, ExitReason.AGENT_ERROR, ExitReason.SCORECARD_CLOSED}
    failed = [
        {"gameId": agent.game_id, "exitReason": str(agent.exit_reason)}
        for agent in agents
        if agent.exit_reason in invalid_reasons
    ]
    if failed:
        raise RuntimeError(f"ARC run contained infrastructure failures: {json.dumps(failed)}")

def assert_gateway_treatment(variant):
    """Abort unless the running gateway serves the treatment this run will record."""
    base = os.getenv("TRELLIS_GATEWAY_URL", "http://127.0.0.1:8787/v1").rstrip("/")
    candidate_path = os.getenv("TRELLIS_CANDIDATE")
    candidate = json.loads(Path(candidate_path).read_text())["id"] if candidate_path else "baseline"
    response = requests.get(f"{base.removesuffix('/v1')}/health", timeout=10)
    response.raise_for_status()
    health = response.json()
    harness = harness_settings()
    expected = {"memoryMode": variant, "candidate": candidate,
                "planningConcurrency": harness["planningConcurrency"],
                "actionConcurrency": harness["actionConcurrency"]}
    actual = {key: health.get(key) for key in expected}
    if actual != expected:
        raise RuntimeError(f"gateway treatment mismatch: expected {json.dumps(expected)}, gateway serves {json.dumps(actual)}")

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--sample-size", type=int, default=int(os.getenv("TRELLIS_SAMPLE_SIZE", "10")))
    p.add_argument("--seed", default=os.getenv("TRELLIS_SAMPLE_SEED", "smithers-trellis-v1"))
    p.add_argument("--games", help="comma-separated exact games for a recoverable batch of a frozen sample")
    p.add_argument("--dry-run", action="store_true", help="resolve and persist the sample without playing")
    p.add_argument("--variant", choices=["baseline", "recall", "learn"], default=os.getenv("TRELLIS_MEMORY_MODE", "learn"))
    p.add_argument(
        "--output-dir",
        type=Path,
        help="write this run's manifest, scorecard, and report here instead of overwriting results/<variant>",
    )
    args = p.parse_args()
    os.environ.setdefault("TRELLIS_GATEWAY_KEY", "local-trellis")
    if not args.dry_run:
        assert_gateway_treatment(args.variant)
    configure_arc_http_timeout()
    arcade = retry_network("ARC client initialization", lambda: Arcade(operation_mode=OperationMode.ONLINE))
    games = [environment.game_id for environment in arcade.available_environments]
    if not games: raise SystemExit("The official ARC SDK returned no public games")
    try:
        selected = select_games(games, args.sample_size, args.seed, args.games)
    except ValueError as error:
        raise SystemExit(str(error)) from error
    result_dir = args.output_dir or Path("results") / args.variant
    result_dir.mkdir(parents=True, exist_ok=True)
    manifest = build_manifest(games, selected, args.seed, args.variant)
    (result_dir / "sample-manifest.json").write_text(json.dumps(manifest, indent=2)+"\n")
    if args.dry_run:
        print(json.dumps(manifest, indent=2))
        return
    swarm = retry_network(
        "ARC scorecard client initialization",
        lambda: Swarm(build_root_url(), selected, tags=["smithers", "trellis", "fable-opus-sol-terra", f"memory:{args.variant}", f"seed:{args.seed}"], config="trellis-fable-opus-sol-terra"),
    )
    harden_swarm_startup(swarm)
    swarm.agent_class = TrellisAgent
    scorecard = swarm.main()
    assert_complete_run(swarm.agents)
    if scorecard:
        scorecard_payload = scorecard.model_dump(mode="json")
        (result_dir / "scorecard.json").write_text(json.dumps(scorecard_payload, indent=2)+"\n")
        report = estimate_report(scorecard_payload, manifest["suiteSize"])
        report["sampleSeed"] = args.seed
        report["variant"] = args.variant
        report["sampleManifest"] = str(result_dir / "sample-manifest.json")
        # Keep the exact manifest in the report as well as beside it. A later
        # run can no longer silently change the population behind this score.
        report["manifest"] = manifest
        (result_dir / "report.json").write_text(json.dumps(report, indent=2)+"\n")
        interval = report["observed95Interval"]
        print(f"Estimated full-suite ARC-AGI-3 score: {report['estimatedFullSuiteScore']:.1%}")
        if interval:
            print(f"Observed 95% interval: [{interval[0]:.1%}, {interval[1]:.1%}]")

if __name__ == "__main__": main()
