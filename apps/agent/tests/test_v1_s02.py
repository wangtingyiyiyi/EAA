from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.analysis import run_configured_analysis
from app.budget import BudgetLedger, WEB_V1_DEMO_ACTOR, WEB_V1_DEMO_ALLOCATION
from app.config import load_config
from app.contracts import ContractError, ToolCall
from app.main import create_app
from app.runtime import render_answer, validate_final_answer
from app.tools import MonthIntent, build_sales_evidence, validate_tool_batch
from tests.web_demo import comparison_body


def test_v1_only_accepts_comparison_intent_without_context_overrides() -> None:
    call = ToolCall("call-s02", "get_sales_metrics", '{"periodIntent":{"kind":"current_month_comparison"}}')
    with pytest.raises(ContractError):
        validate_tool_batch((call,), relative_months=True)
    assert validate_tool_batch((call,), relative_months=True, allow_comparison=True)[1] == MonthIntent("current_month_comparison")
    invalid = ToolCall("call-s02", "get_sales_metrics", '{"periodIntent":{"kind":"current_month_comparison","year":2025}}')
    with pytest.raises(ContractError):
        validate_tool_batch((invalid,), relative_months=True, allow_comparison=True)


@pytest.mark.parametrize("prior_count, prior_amount, expected_rate", [(180, None, "41.16"), (0, "0.00", None)])
def test_s02_evidence_preserves_node_math_and_zero_denominator(prior_count, prior_amount, expected_rate) -> None:
    body = comparison_body(prior_count=prior_count, prior_amount=prior_amount)
    evidence = build_sales_evidence(json.dumps(body), 200, MonthIntent("current_month_comparison"), "call-s02")
    assert evidence.comparison is not None
    assert evidence.comparison.sales_rate_percent == expected_rate
    final = validate_final_answer(json.dumps({
        "metric": "paid_sales_amount", "currency": "CNY", "currentPeriod": evidence.current_period.as_wire(),
        "salesAmount": evidence.sales_amount, "orderCount": evidence.order_count,
    }), evidence)
    rendered = render_answer(final, comparison=evidence.comparison)
    assert ("+41.16%" if expected_rate else "变化率不适用") in rendered


@pytest.mark.parametrize("kind", ["baseline-end", "total-change", "rate", "truncated"])
def test_s02_rejects_tampered_comparison(kind) -> None:
    body = comparison_body()
    if kind == "baseline-end":
        body["context"]["baselinePeriod"]["endExclusive"] = "2026-10-31T16:00:00.000Z"
    elif kind == "total-change":
        body["change"]["salesAmount"] = "0.00"
    elif kind == "rate":
        body["change"]["salesRatePercent"] = "41.15"
    else:
        body["context"]["baselineTruncated"] = True
    with pytest.raises(ContractError):
        build_sales_evidence(json.dumps(body), 200, MonthIntent("current_month_comparison"), "call-s02")


def test_v1_agent_requires_server_actor_and_rejects_legacy_ledger(trusted_env) -> None:
    token = "x" * 32
    trusted_env["AGENT_ALLOCATION_ID"] = WEB_V1_DEMO_ALLOCATION
    config = load_config(trusted_env)
    BudgetLedger.initialize_for_test(config.ledger_path, config.lock_path, config.authorization_id)
    app = create_app(token, lambda q: run_configured_analysis(q, trusted_env), v1_demo=True)
    client = TestClient(app)
    route = "/internal/analysis/run"
    question = {"question": "本月销售额是多少？"}
    headers = {"Authorization": f"Bearer {token}"}
    assert client.post(route, json=question, headers=headers).status_code == 403
    spoofed = {**headers, "X-EAA-Demo-Actor": "browser-user"}
    assert client.post(route, json=question, headers=spoofed).status_code == 403
    trusted = {**headers, "X-EAA-Demo-Actor": WEB_V1_DEMO_ACTOR}
    rejected = client.post(route, json=question, headers=trusted)
    assert rejected.json()["error"]["code"] == "BUDGET_LEDGER_INVALID"
    assert not config.trace_dir.exists()
