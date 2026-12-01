"""Loopback ASGI fixture. Model and Gateway are injected with in-memory mocks."""
from __future__ import annotations

import argparse
import json
import os
import re
import tempfile
import time
from dataclasses import replace
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from types import SimpleNamespace

import httpx
import uvicorn

from app.analysis import run_analysis
from app.budget import BudgetLedger
from app.config import TrustedConfig
from app.gateway_client import GatewayClient
from app.llm_client import DeepSeekClient
from app.main import create_app
from app.runtime import NativeRuntime
from app.supervisor import WorkerAdmission
from tests.test_tool_execution import success_body

DIAGNOSTICS = Path(__file__).resolve().parents[3] / "docs/testing/M1.3_DIAGNOSTICS.json"


class MockCompletions:
    def __init__(self, run_id: str):
        self.run_id = run_id

    def create(self, **request):
        messages = request["messages"]
        content, calls = None, []
        assert request["tools"][0]["function"]["parameters"]["required"] == ["periodIntent"]
        if request["tool_choice"] == "auto":
            question = messages[-1]["content"]
            explicit = re.findall(r"(\d{4})(?:\s*年\s*|[-/])(\d{1,2})(?:\s*月|\b)", question)
            kinds = [kind for kind, pattern in (
                ("current_month", r"本月|这个月"), ("previous_month", r"上月|上个月"),
            ) if re.search(pattern, question)]
            if re.search(r"环比|同比|增长|区域|季度", question):
                content = "UNSUPPORTED_QUERY"
            elif len(kinds) + len(explicit) != 1:
                content = "CLARIFY_MONTH"
            else:
                intent = ({"kind": "explicit_month", "year": int(explicit[0][0]), "month": int(explicit[0][1])}
                          if explicit else {"kind": kinds[0]})
                calls = [SimpleNamespace(id=f"{self.run_id}:mock-tool", function=SimpleNamespace(
                    name="get_sales_metrics", arguments=json.dumps({"periodIntent": intent}),
                ))]
        else:
            assert request["tool_choice"] == "none"
            assert request["response_format"] == {"type": "json_object"}
            evidence = json.loads(messages[-1]["content"])
            assert messages[-1]["tool_call_id"] == messages[-2]["tool_calls"][0]["id"]
            context, current = evidence["context"], evidence["current"]
            content = json.dumps({**{key: context[key] for key in ("metric", "currency", "currentPeriod")},
                                  **{key: current[key] for key in ("salesAmount", "orderCount")}})
        return SimpleNamespace(
            id=f"{self.run_id}:{request['tool_choice']}", model="deepseek-flash",
            choices=[SimpleNamespace(finish_reason="tool_calls" if calls else "stop",
                                     message=SimpleNamespace(content=content, tool_calls=calls))],
        )


def mock_gateway(request: httpx.Request, scenario: str) -> httpx.Response:
    body = json.loads(request.content)
    assert set(body) == {"scope", "periodIntent"} and body["scope"] == {}
    intent = body["periodIntent"]
    if scenario == "gateway":
        return httpx.Response(503, json={"status": "error", "tool": "get_sales_metrics", "code": "DATA_SOURCE_UNAVAILABLE",
                                        "message": "Mock gateway error", "analysisId": None, "retryable": True})
    if scenario == "unknown":
        return httpx.Response(503, json={"status": "error", "tool": "get_sales_metrics", "code": "COVERAGE_UNKNOWN",
                                        "message": "Mock coverage error", "analysisId": None, "retryable": False})
    if intent["kind"] == "current_month":
        year, month = 2026, 11
        end = "2026-11-14T20:00:00+08:00" if scenario == "mismatch" else "2026-11-15T20:00:00+08:00"
    else:
        year, month = (2026, 10) if intent["kind"] == "previous_month" else (intent["year"], intent["month"])
        next_year, next_month = (year + 1, 1) if month == 12 else (year, month + 1)
        end = f"{next_year:04d}-{next_month:02d}-01T00:00:00+08:00"
    key = f"{year:04d}-{month:02d}"
    row = json.loads(DIAGNOSTICS.read_text())["monthly"].get(key)
    if row is None or key == "2026-11" and intent["kind"] != "current_month":
        return httpx.Response(400, json={"status": "error", "tool": "get_sales_metrics", "code": "COVERAGE_INSUFFICIENT",
                                        "message": "Mock coverage error", "analysisId": None, "retryable": False})
    if scenario == "zero":
        row = {"orders": 0, "cents": "0"}
    count, amount = row["orders"], Decimal(row["cents"]) / 100
    aov = str((amount / count).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)) if count else None
    result = success_body(count=str(count), amount=f"{amount:.2f}", aov=aov)
    result["context"]["currentPeriod"] = {"start": f"{key}-01T00:00:00+08:00", "endExclusive": end}
    return httpx.Response(200, json=result)


def worker(connection, run_id: str, payload: dict) -> dict:
    scenario = os.environ.get("EAA_WEB_FIXTURE_SCENARIO", "success")
    if scenario == "timeout":
        time.sleep(10)
        raise TimeoutError
    model = DeepSeekClient(api_key="unused", base_url="https://example.invalid", model="deepseek-flash",
                           relative_months=True, client=SimpleNamespace(chat=SimpleNamespace(completions=MockCompletions(run_id))))

    def emit(event, phase, data):
        connection.send({"type": "event", "runId": run_id, "event": event, "phase": phase, "data": data})

    emit("config.validated", "initialized", {"provider": "deepseek", "model": "deepseek-flash",
         "thinking": "disabled", "stream": False, "maxTokens": 1024, "retry": 0, "executionMode": "mock"})
    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="unused",
                       transport=httpx.MockTransport(lambda request: mock_gateway(request, scenario))) as gateway:
        return NativeRuntime(model=model, adapter=gateway, admission=WorkerAdmission(connection, run_id),
                             emit=emit, relative_months=True).run(payload["question"], run_id).as_dict()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--runtime", type=Path, required=True)
    parser.add_argument("--scenario", choices=("success", "gateway", "timeout", "mismatch", "zero", "unknown"), default="success")
    parser.add_argument("--interactive", action="store_true")
    args = parser.parse_args()
    directory = args.runtime.resolve(strict=True)
    directory.relative_to(Path(tempfile.gettempdir()).resolve())
    if any(directory.iterdir()):
        raise RuntimeError("The demo requires a fresh temporary directory")
    os.environ["EAA_TEST_NETWORK_BLOCK"] = "1"
    os.environ["EAA_WEB_FIXTURE_SCENARIO"] = args.scenario
    ledger = directory / "budget" / "demo.json"
    config = TrustedConfig(
        api_key="placeholder", api_base_url="https://example.invalid", model="deepseek-flash",
        gateway_url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", gateway_token="unused",
        ledger_path=ledger, lock_path=ledger.with_suffix(".lock"), trace_dir=directory / "traces",
        authorization_id="web-analysis-offline-demo", allocation_id="engineer_e2e",
        run_timeout_seconds=2 if args.scenario == "timeout" else 60,
    )
    if not args.interactive:
        BudgetLedger.initialize_for_test(config.ledger_path, config.lock_path, config.authorization_id)

    def execute(question: str) -> tuple[int, dict]:
        active = config
        if args.interactive:
            case_dir = Path(tempfile.mkdtemp(prefix="run-", dir=directory))
            ledger_path = case_dir / "budget" / "demo.json"
            active = replace(config, ledger_path=ledger_path, lock_path=ledger_path.with_suffix(".lock"),
                             trace_dir=case_dir / "traces")
            BudgetLedger.initialize_for_test(active.ledger_path, active.lock_path, active.authorization_id)
        return run_analysis(question, active, worker_entry="tests.web_demo:worker")

    uvicorn.run(create_app(os.environ["AGENT_WEB_RUN_TOKEN"], execute), host="127.0.0.1", port=args.port,
                access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
