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
from app.budget import (BudgetLedger, WEB_V1_DAILY_ALLOCATION, WEB_V1_DAILY_POLICY,
                        WEB_V1_DEMO_ALLOCATION, initial_ledger, initial_v1_demo_for_test, validate_ledger)
from app.config import TrustedConfig
from app.conversation import DailyConversation
from app.gateway_client import GatewayClient
from app.llm_client import DeepSeekClient
from app.main import create_app
from app.runtime import NativeRuntime
from app.supervisor import WorkerAdmission
from app.tools import BREAKDOWN_ROUTE, BREAKDOWN_TOOL_NAME, QUARTER_ROUTE, QUARTER_TOOL_NAME
from tests.test_tool_execution import success_body

DIAGNOSTICS = Path(__file__).resolve().parents[3] / "docs/testing/M1.3_DIAGNOSTICS.json"


class MockCompletions:
    def __init__(self, run_id: str, v1_demo: bool, ranking: bool, decline: bool):
        self.run_id = run_id
        self.v1_demo = v1_demo
        self.ranking = ranking
        self.decline = decline

    def create(self, **request):
        messages = request["messages"]
        if len(messages) == 2 and os.environ.get("EAA_WEB_FIXTURE_PAUSE_STAGE") == "model":
            time.sleep(3)
        content, calls = None, []
        tools = [tool["function"]["name"] for tool in request["tools"]]
        default_tools = ["get_sales_metrics", *(["rank_regions"] if self.ranking else []),
                         *([QUARTER_TOOL_NAME] if self.decline else [])]
        if tools == [BREAKDOWN_TOOL_NAME]:
            assert self.decline and request["tool_choice"] == "auto" and "response_format" not in request
            assert [message["role"] for message in messages] == ["system", "user", "assistant", "tool"]
            data = json.loads(messages[-1]["content"])
            assert data["branch"] == "declined" and data["dimension"] in {"customer", "product"}
            calls = [SimpleNamespace(id=f"{self.run_id}:mock-breakdown", function=SimpleNamespace(
                name=BREAKDOWN_TOOL_NAME, arguments=json.dumps({"dimension": data["dimension"]}),
            ))]
        elif request["tool_choice"] == "auto":
            assert tools == default_tools
            assert request["tools"][0]["function"]["parameters"]["required"] == ["periodIntent"]
            question = messages[-1]["content"]
            explicit = re.findall(r"(\d{4})(?:\s*年\s*|[-/])(\d{1,2})(?:\s*月|\b)", question)
            kinds = [kind for kind, pattern in (
                ("current_month", r"本月|这个月"), ("previous_month", r"上月|上个月"),
            ) if re.search(pattern, question)]
            intent = None
            tool_name = "get_sales_metrics"
            if self.decline and re.search(r"华东", question) and re.search(r"季度", question):
                calls = [SimpleNamespace(id=f"{self.run_id}:mock-quarter", function=SimpleNamespace(
                    name=QUARTER_TOOL_NAME, arguments="{}",
                ))]
            elif self.ranking and kinds == ["current_month"] and re.search(r"区域.*最低", question):
                intent = {"kind": "current_month"}
                tool_name = "rank_regions"
            elif re.search(r"同比|区域|季度", question):
                content = "UNSUPPORTED_QUERY"
            elif self.v1_demo and len(kinds) == 2 and not explicit and re.search(r"比|增长|变化|差", question):
                intent = {"kind": "current_month_comparison"}
            elif re.search(r"环比|增长", question):
                content = "UNSUPPORTED_QUERY"
            elif len(kinds) + len(explicit) != 1:
                content = "CLARIFY_MONTH"
            else:
                intent = ({"kind": "explicit_month", "year": int(explicit[0][0]), "month": int(explicit[0][1])}
                          if explicit else {"kind": kinds[0]})
            if (question == "上月销售额是多少？"
                    and os.environ.get("EAA_WEB_FIXTURE_WRONG_FOLLOW_UP") == "1"):
                intent = {"kind": "current_month"}
            if intent:
                calls = [SimpleNamespace(id=f"{self.run_id}:mock-tool", function=SimpleNamespace(
                    name=tool_name, arguments=json.dumps({"periodIntent": intent}),
                ))]
        else:
            assert request["tool_choice"] == "none"
            assert request["response_format"] == {"type": "json_object"}
            evidence = json.loads(messages[-1]["content"])
            assert messages[-1]["tool_call_id"] == messages[-2]["tool_calls"][0]["id"]
            name = messages[-2]["tool_calls"][0]["function"]["name"]
            assert tools == default_tools + ([BREAKDOWN_TOOL_NAME] if name == BREAKDOWN_TOOL_NAME else [])
            if name in {"rank_regions", QUARTER_TOOL_NAME, BREAKDOWN_TOOL_NAME}:
                content = json.dumps(evidence)
            else:
                context, current = evidence["context"], evidence["current"]
                content = json.dumps({**{key: context[key] for key in ("metric", "currency", "currentPeriod")},
                                      **{key: current[key] for key in ("salesAmount", "orderCount")}})
        return SimpleNamespace(
            id=f"{self.run_id}:{len(messages)}:{request['tool_choice']}", model="deepseek-flash",
            choices=[SimpleNamespace(finish_reason="tool_calls" if calls else "stop",
                                     message=SimpleNamespace(content=content, tool_calls=calls))],
        )


def comparison_body(*, prior_count: int = 180, prior_amount: str | None = None) -> dict:
    """Use archived amounts and a synthetic baseline order count for the mock."""
    diagnostics = json.loads(DIAGNOSTICS.read_text())
    month = diagnostics["s02"]["month"]
    window = month["windows"]
    amount = Decimal(month["current_cents"]) / 100
    prior = Decimal(prior_amount) if prior_amount is not None else Decimal(month["previous_cents"]) / 100
    count = diagnostics["monthly"]["2026-11"]["orders"]
    average = amount / count
    prior_average = prior / prior_count if prior_count else None

    def money(number):
        return str(number.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))

    def rate(value, denominator):
        return money((value - denominator) * 100 / denominator) if denominator else None

    result = success_body(count=str(count), amount=money(amount), aov=money(average))
    result["context"].update({
        "currentPeriod": {"start": window["start"], "endExclusive": window["end"]},
        "baselinePeriod": {"start": window["previousStart"], "endExclusive": window["previousEnd"]},
        "comparisonMode": "double", "comparisonBasis": "previous_month_same_progress", "baselineTruncated": window["truncated"],
    })
    result["baseline"] = {"salesAmount": money(prior), "orderCount": str(prior_count),
                          "averageOrderValue": money(prior_average) if prior_average is not None else None}
    result["change"] = {
        "salesAmount": money(amount - prior), "salesRatePercent": rate(amount, prior),
        "orderCount": str(count - prior_count), "orderCountRatePercent": rate(Decimal(count), Decimal(prior_count)),
        "averageOrderValue": money(average - prior_average) if prior_average is not None else None,
        "averageOrderValueRatePercent": rate(average, prior_average),
    }
    result["matching"]["baseline"] = "has_orders" if prior_count else "no_matching_orders"
    if not prior: result["warnings"].append("SALES_RATE_BASELINE_ZERO")
    if not prior_count: result["warnings"].extend(("ORDER_COUNT_RATE_BASELINE_ZERO", "AVERAGE_ORDER_VALUE_CHANGE_UNAVAILABLE"))
    return result


def mock_gateway(request: httpx.Request, scenario: str) -> httpx.Response:
    pause = os.environ.get("EAA_WEB_FIXTURE_PAUSE_STAGE")
    if pause == "tool" or (pause == "breakdown" and request.url.path == BREAKDOWN_ROUTE):
        time.sleep(3)
    body = json.loads(request.content)
    if request.url.path == "/internal/tools/rank_regions":
        assert body == {"periodIntent": {"kind": "current_month"}}
        return httpx.Response(200, json=json.loads(os.environ["EAA_WEB_FIXTURE_RANKING"]))
    if request.url.path in {QUARTER_ROUTE, BREAKDOWN_ROUTE}:
        payload = json.loads(os.environ["EAA_WEB_FIXTURE_S05"])
        if request.url.path == QUARTER_ROUTE:
            assert body == {}
            value = payload["comparison"]
        else:
            value = payload["breakdown"]
            assert value and body == {"dimension": value["context"]["dimension"]}
        return httpx.Response(200 if value["status"] == "ok" else 503, json=value)
    assert set(body) == {"scope", "periodIntent"} and body["scope"] == {}
    intent = body["periodIntent"]
    if scenario == "gateway":
        return httpx.Response(503, json={"status": "error", "tool": "get_sales_metrics", "code": "DATA_SOURCE_UNAVAILABLE",
                                        "message": "Mock gateway error", "analysisId": None, "retryable": True})
    if scenario == "unknown":
        return httpx.Response(503, json={"status": "error", "tool": "get_sales_metrics", "code": "COVERAGE_UNKNOWN",
                                        "message": "Mock coverage error", "analysisId": None, "retryable": False})
    if intent["kind"] == "current_month_comparison":
        return httpx.Response(200, json=comparison_body())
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
    delay = float(os.environ.get("EAA_WEB_FIXTURE_DELAY", "0"))
    if delay:
        time.sleep(delay)
    v1_demo = os.environ.get("EAA_WEB_FIXTURE_V1") == "1"
    ranking = bool(os.environ.get("EAA_WEB_FIXTURE_RANKING"))
    decline = bool(os.environ.get("EAA_WEB_FIXTURE_S05"))
    model = DeepSeekClient(api_key="unused", base_url="https://example.invalid", model="deepseek-flash",
                           relative_months=True, allow_comparison=v1_demo, allow_ranking=ranking, allow_decline=decline,
                           client=SimpleNamespace(chat=SimpleNamespace(completions=MockCompletions(run_id, v1_demo, ranking, decline))))

    def emit(event, phase, data):
        connection.send({"type": "event", "runId": run_id, "event": event, "phase": phase, "data": data})

    emit("config.validated", "initialized", {"provider": "deepseek", "model": "deepseek-flash",
         "thinking": "disabled", "stream": False, "maxTokens": 1024, "retry": 0, "executionMode": "mock"})
    with GatewayClient(url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", token="unused",
                       transport=httpx.MockTransport(lambda request: mock_gateway(request, scenario))) as gateway:
        return NativeRuntime(model=model, adapter=gateway, admission=WorkerAdmission(connection, run_id),
                             emit=emit, relative_months=True, allow_comparison=v1_demo,
                             allow_ranking=ranking, allow_decline=decline).run(
                                 payload["question"], run_id,
                                 require_previous_month_sales=payload.get("require_previous_month_sales") is True,
                             ).as_dict()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--runtime", type=Path, required=True)
    parser.add_argument("--scenario", choices=("success", "gateway", "timeout", "mismatch", "zero", "unknown"), default="success")
    parser.add_argument("--interactive", action="store_true")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--v1", action="store_true")
    mode.add_argument("--daily", action="store_true")
    parser.add_argument("--delay", type=float, default=0)
    parser.add_argument("--examples", action="store_true")
    args = parser.parse_args()
    if args.examples and not args.daily:
        parser.error("The examples suite requires daily mode")
    decline = bool(os.environ.get("EAA_WEB_FIXTURE_S05"))
    if (os.environ.get("EAA_WEB_FIXTURE_RANKING") or decline) and not args.daily:
        parser.error("Ranking and quarter fixtures require daily mode")
    directory = args.runtime.resolve(strict=True)
    directory.relative_to(Path(tempfile.gettempdir()).resolve())
    if any(directory.iterdir()):
        raise RuntimeError("The demo requires a fresh temporary directory")
    os.environ["EAA_TEST_NETWORK_BLOCK"] = "1"
    os.environ["EAA_WEB_FIXTURE_SCENARIO"] = args.scenario
    os.environ["EAA_WEB_FIXTURE_V1"] = "1" if args.v1 or args.daily else "0"
    os.environ["EAA_WEB_FIXTURE_DELAY"] = str(args.delay)
    ledger = directory / "budget" / "demo.json"
    config = TrustedConfig(
        api_key="placeholder", api_base_url="https://example.invalid", model="deepseek-flash",
        gateway_url="http://127.0.0.1:3001/internal/tools/get_sales_metrics", gateway_token="unused",
        ledger_path=ledger, lock_path=ledger.with_suffix(".lock"), trace_dir=directory / "traces",
        authorization_id="web-analysis-offline-demo",
        allocation_id=(WEB_V1_DAILY_ALLOCATION if args.daily else
                       WEB_V1_DEMO_ALLOCATION if args.v1 else "engineer_e2e"),
        run_timeout_seconds=2 if args.scenario == "timeout" else 60,
        enable_decline_analysis=decline,
    )
    if (args.v1 or args.daily) and args.interactive:
        parser.error("V1 fixtures require one shared temporary Ledger per demo")
    if not args.interactive:
        BudgetLedger.initialize_for_test(config.ledger_path, config.lock_path, config.authorization_id)
        if args.v1:
            config.ledger_path.write_text(json.dumps(initial_v1_demo_for_test(config.authorization_id)) + "\n")
        elif args.daily:
            daily_limits = {"model": 9, "tool": 5} if decline else {"model": 6, "tool": 3}
            if args.examples:
                daily_limits = {"model": 18, "tool": 9}
            doc = initial_ledger(config.authorization_id)
            doc.update(policyVersion=WEB_V1_DAILY_POLICY, approvalId="OFFLINE-FIXTURE", totalLimits=daily_limits,
                       experimentAllocations={WEB_V1_DAILY_ALLOCATION: {"limits": daily_limits}})
            config.ledger_path.write_text(json.dumps(validate_ledger(doc, config.authorization_id)) + "\n")

    def execute(question: str, execution=None) -> tuple[int, dict]:
        active = config
        if args.interactive:
            case_dir = Path(tempfile.mkdtemp(prefix="run-", dir=directory))
            ledger_path = case_dir / "budget" / "demo.json"
            active = replace(config, ledger_path=ledger_path, lock_path=ledger_path.with_suffix(".lock"),
                             trace_dir=case_dir / "traces")
            BudgetLedger.initialize_for_test(active.ledger_path, active.lock_path, active.authorization_id)
        return run_analysis(question, active, worker_entry="tests.web_demo:worker", execution=execution)

    conversation = DailyConversation(directory / "conversation.sqlite3") if args.daily else None
    uvicorn.run(create_app(os.environ["AGENT_WEB_RUN_TOKEN"], execute, v1_demo=args.v1, daily=conversation,
                           execute_daily=execute),
                host="127.0.0.1", port=args.port,
                access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
