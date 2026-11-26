from __future__ import annotations

import pytest

from app.contracts import EvaluationCheck
from evaluation.evaluator import REQUIRED_GATES, evaluate_checks, evaluate_trace, validate_raw_final_content


def checks(status: str = "PASS"):
    return tuple(EvaluationCheck(gate, status, "expected", "observed", "trace:1") for gate in REQUIRED_GATES)


def test_all_18_unique_gates_are_required_for_pass() -> None:
    assert evaluate_checks("case", "run", checks()).status == "PASS"
    assert evaluate_checks("case", "run", checks()[:-1]).status == "NOT_VERIFIED"
    duplicated = checks()[:-1] + (checks()[0],)
    assert evaluate_checks("case", "run", duplicated).status == "NOT_VERIFIED"


def test_fail_dominates_and_missing_evidence_stays_not_verified() -> None:
    failed = list(checks())
    failed[6] = EvaluationCheck("EV-07", "FAIL", "real tool", "mock", None)
    assert evaluate_checks("case", "run", failed).status == "FAIL"
    missing = list(checks())
    missing[12] = EvaluationCheck("EV-13", "NOT_VERIFIED", "raw", "missing", None)
    assert evaluate_checks("case", "run", missing).status == "NOT_VERIFIED"


def test_ev13_raw_content_is_independently_strictly_reparsed() -> None:
    parsed = {"metric": "paid_sales_amount", "currency": "CNY",
              "currentPeriod": {"start": "s", "endExclusive": "e"},
              "salesAmount": "1.00", "orderCount": "1"}
    raw = '{\n "metric":"paid_sales_amount","currency":"CNY","currentPeriod":{"start":"s","endExclusive":"e"},"salesAmount":"1.00","orderCount":"1"}'
    assert validate_raw_final_content(raw, parsed)
    assert not validate_raw_final_content(raw[:-1] + ',"orderCount":"1"}', parsed)
    assert not validate_raw_final_content("```json\n" + raw + "\n```", parsed)


def _real_evidence():
    period = {"start": "2026-10-01T00:00:00+08:00", "endExclusive": "2026-11-01T00:00:00+08:00"}
    final = {"metric": "paid_sales_amount", "currency": "CNY", "currentPeriod": period,
             "salesAmount": "2483540.00", "orderCount": "369"}
    projection = {"status": "ok", "current": {"salesAmount": "2483540.00", "orderCount": "369"}}
    rows = [
        ("config.validated", {"provider": "deepseek", "executionMode": "real"}),
        ("model.request.started", {"round": 1, "toolChoice": "auto", "messages": []}),
        ("tool.call.proposed", {"toolCallId": "call-1", "toolName": "get_sales_metrics",
                                "arguments": {"currentPeriod": period}}),
        ("tool.execution.started", {"toolCallId": "call-1", "route": "/internal/tools/get_sales_metrics",
                                    "request": {"scope": {}, "currentPeriod": period}}),
        ("tool.execution.completed", {"httpStatus": 200}),
        ("tool.response.validated", {"response": {"status": "ok", "tool": "get_sales_metrics"}}),
        ("evidence.accepted", {"evidence": {**final, "currentPeriod": period}}),
        ("message.tool.appended", {"toolCallId": "call-1", "projection": projection}),
        ("model.request.started", {"round": 2, "toolChoice": "none", "messages": [projection]}),
        ("model.response.validated", {"toolCalls": [], "finalSalesAnswer": final,
                                      "rawFinalContent": __import__("json").dumps(final)}),
        ("run.completed", {"status": "completed"}),
    ]
    trace = [{"runId": "run-1", "sequence": number, "event": event, "data": data}
             for number, (event, data) in enumerate(rows, 1)]
    ledger = {"consumedAttempts": [
        {"runId": "run-1", "kind": "model"}, {"runId": "run-1", "kind": "tool"},
        {"runId": "run-1", "kind": "model"},
    ]}
    case = {"caseId": "EVAL-S01-A-001", "expected": {**final, "currentPeriod": period}}
    return case, trace, ledger


def test_evaluator_reconstructs_all_gates_without_trusting_pass_labels() -> None:
    case, trace, ledger = _real_evidence()
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert report.status == "PASS"
    assert len(report.checks) == 18


@pytest.mark.parametrize("mutation,expected", [
    (lambda trace, ledger: trace.__setitem__(0, {**trace[0], "data": {"provider": "deepseek", "executionMode": "mock"}}), "FAIL"),
    (lambda trace, ledger: trace[1]["data"].update(toolChoice="required"), "FAIL"),
    (lambda trace, ledger: trace[2]["data"].update(toolCallId="forged"), "FAIL"),
    (lambda trace, ledger: trace[9]["data"].pop("rawFinalContent"), "NOT_VERIFIED"),
    (lambda trace, ledger: trace[10]["data"].update(status="failed"), "FAIL"),
    (lambda trace, ledger: ledger["consumedAttempts"].append({"runId": "run-1", "kind": "tool"}), "FAIL"),
])
def test_evaluator_detects_mock_forcing_id_forgery_missing_raw_failure_and_overspend(mutation, expected) -> None:
    case, trace, ledger = _real_evidence()
    mutation(trace, ledger)
    assert evaluate_trace(case, "run-1", trace, ledger, security_verified=True).status == expected


def test_evaluator_rejects_wrong_sequence_cross_run_and_missing_trace() -> None:
    case, trace, ledger = _real_evidence()
    trace[4]["sequence"] = 99
    trace[5]["runId"] = "other"
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert report.status == "FAIL"
    assert evaluate_trace(case, "run-1", [], ledger, security_verified=True).status == "NOT_VERIFIED"
