import json

import pytest

from app.analysis import run_analysis
from app.budget import BudgetLedger, WEB_V1_DAILY_ALLOCATION, WEB_V1_DAILY_POLICY, initial_ledger, validate_ledger
from app.config import load_config
from app.contracts import ContractError, ToolCall
from app.decline import select_breakdown
from app.tools import BREAKDOWN_TOOL_NAME, QUARTER_TOOL_NAME, QuarterIntent, build_sales_evidence, validate_tool_batch
from tests.web_demo import comparison_body


def quarter_body():
    body = comparison_body(prior_count=257, prior_amount="2000000.00")
    body["context"].update(
        scope={"regionId": "27"}, comparisonBasis="previous_quarter_same_progress",
        currentPeriod={"start": "2026-10-01T00:00:00+08:00", "endExclusive": "2026-11-15T20:00:00+08:00"},
        baselinePeriod={"start": "2026-07-01T00:00:00+08:00", "endExclusive": "2026-08-15T20:00:00+08:00"},
    )
    return body


def test_s05_rejects_untrusted_parameters_and_wrong_followup():
    compare = ToolCall("compare", QUARTER_TOOL_NAME, "{}")
    with pytest.raises(ContractError):
        validate_tool_batch((compare,))
    with pytest.raises(ContractError):
        validate_tool_batch((ToolCall("compare", QUARTER_TOOL_NAME, '{"scope":{"regionId":"1"}}'),), allow_decline=True)
    evidence = build_sales_evidence(json.dumps(quarter_body()), 200, QuarterIntent(), compare.id)
    with pytest.raises(ContractError):
        select_breakdown((ToolCall("next", BREAKDOWN_TOOL_NAME, '{"dimension":"customer"}'),), evidence, compare)


@pytest.mark.parametrize("field, value", [
    ("scope", {}), ("comparisonBasis", "previous_month_same_progress"),
    ("coverageStatus", "partial"), ("baselineTruncated", True),
    ("baselinePeriod", {"start": "2026-07-01T00:00:00+08:00", "endExclusive": "2026-08-16T20:00:00+08:00"}),
])
def test_s05_rejects_untrusted_comparison(field, value):
    body = quarter_body()
    body["context"][field] = value
    with pytest.raises(ContractError):
        build_sales_evidence(json.dumps(body), 200, QuarterIntent(), "compare")


@pytest.mark.parametrize(("allocation", "flag", "enabled"), [
    (WEB_V1_DAILY_ALLOCATION, None, True),
    (WEB_V1_DAILY_ALLOCATION, "0", False),
    ("engineer_e2e", "1", False),
])
def test_s05_defaults_on_only_for_daily_allocation(trusted_env, allocation, flag, enabled):
    trusted_env["AGENT_ALLOCATION_ID"] = allocation
    trusted_env.pop("ANALYSIS_S05", None)
    if flag is not None:
        trusted_env["ANALYSIS_S05"] = flag
    assert load_config(trusted_env).enable_decline_analysis is enabled


def test_s05_stops_before_extra_tool_when_quota_is_unavailable(trusted_env, monkeypatch):
    trusted_env.update(AGENT_ALLOCATION_ID=WEB_V1_DAILY_ALLOCATION, ANALYSIS_S05="1")
    config = load_config(trusted_env)
    BudgetLedger.initialize_for_test(config.ledger_path, config.lock_path, config.authorization_id)
    limits = {"model": 3, "tool": 1}
    ledger = initial_ledger(config.authorization_id)
    ledger.update(policyVersion=WEB_V1_DAILY_POLICY, approvalId="OFFLINE-FIXTURE", totalLimits=limits,
                  experimentAllocations={WEB_V1_DAILY_ALLOCATION: {"limits": limits}})
    config.ledger_path.write_text(json.dumps(validate_ledger(ledger, config.authorization_id)))
    monkeypatch.setenv("EAA_WEB_FIXTURE_V1", "1")
    monkeypatch.setenv("EAA_WEB_FIXTURE_S05", json.dumps({"comparison": quarter_body(), "breakdown": None}))
    status, value = run_analysis("分析华东地区本季度销售额下降的原因", config, worker_entry="tests.web_demo:worker")
    assert status == 429 and value["error"]["code"] == "BUDGET_EXHAUSTED"
    after = BudgetLedger(config.ledger_path, config.lock_path, config.authorization_id).read()
    assert [attempt["kind"] for attempt in after["consumedAttempts"]] == ["model", "tool", "model"]
    assert after["reservations"] == after["uncertainReservations"] == []
    trace = config.trace_dir / (value["runId"] + ".jsonl")
    events = [json.loads(line) for line in trace.read_text().splitlines()]
    assert [row["data"]["route"] for row in events if row["event"] == "tool.execution.started"] == [
        "/internal/tools/compare_east_china_sales",
    ]
    assert not any(row["event"] == "run.completed" for row in events)
