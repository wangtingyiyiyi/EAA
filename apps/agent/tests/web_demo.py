"""Loopback ASGI fixture for browser verification. External calls are blocked in the Worker."""
from __future__ import annotations

import argparse
import os
import re
import tempfile
import time
from pathlib import Path

import uvicorn

from app.analysis import analysis_error, run_analysis
from app.budget import BudgetLedger
from app.config import TrustedConfig
from app.main import create_app
from tests.test_control import spawn_production_mock_run


def worker(connection, run_id: str, payload: dict) -> dict:
    scenario = os.environ["EAA_WEB_FIXTURE_SCENARIO"]
    if scenario == "timeout":
        time.sleep(10)
        raise TimeoutError
    return spawn_production_mock_run(
        connection, run_id, {**payload, "gateway_error": scenario == "gateway"}
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--runtime", type=Path, required=True)
    parser.add_argument("--scenario", choices=("success", "gateway", "timeout"), default="success")
    args = parser.parse_args()
    directory = args.runtime.resolve(strict=True)
    directory.relative_to(Path(tempfile.gettempdir()).resolve())
    if any(directory.iterdir()):
        raise RuntimeError("The demo requires a fresh temporary directory")
    os.environ["EAA_TEST_NETWORK_BLOCK"] = "1"
    os.environ["EAA_WEB_FIXTURE_SCENARIO"] = args.scenario
    ledger = directory / "budget" / "demo.json"
    lock = ledger.with_suffix(".lock")
    identity = "web-analysis-offline-demo"
    BudgetLedger.initialize_for_test(ledger, lock, identity)
    config = TrustedConfig(
        api_key="placeholder", api_base_url="https://api.deepseek.com", model="deepseek-flash",
        gateway_url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", gateway_token="unused",
        ledger_path=ledger, lock_path=lock, trace_dir=directory / "traces",
        authorization_id=identity, allocation_id="engineer_e2e",
        run_timeout_seconds=2 if args.scenario == "timeout" else 60,
    )

    def execute(question: str) -> tuple[int, dict]:
        if not re.search(r"2026\s*(?:年\s*10\s*月|[-/]10\b)", question):
            return analysis_error("DATA_SOURCE_UNAVAILABLE")
        return run_analysis(question, config, worker_entry="tests.web_demo:worker")

    uvicorn.run(create_app(os.environ["AGENT_WEB_RUN_TOKEN"], execute), host="127.0.0.1", port=args.port,
                access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
