from __future__ import annotations

import json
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
        ("model.request.started", {"attemptId": "run-1:model:1", "round": 1, "toolChoice": "auto", "messages": []}),
        ("model.request.completed", {"attemptId": "run-1:model:1", "responseId": "r1", "model": "deepseek-flash", "latencyMs": 12}),
        ("tool.call.proposed", {"toolCallId": "call-1", "toolName": "get_sales_metrics",
                                "arguments": {"currentPeriod": period}}),
        ("tool.execution.started", {"toolCallId": "call-1", "route": "/internal/tools/get_sales_metrics",
                                    "request": {"scope": {}, "currentPeriod": period}}),
        ("tool.execution.completed", {"httpStatus": 200, "latencyMs": 9}),
        ("tool.response.validated", {"response": {"status": "ok", "tool": "get_sales_metrics"}}),
        ("evidence.accepted", {"evidence": {"status": "ok", "tool": "get_sales_metrics",
          "context": {"currency": "CNY", "metric": "paid_sales_amount", "currentPeriod": period},
          "current": {"salesAmount": "2483540.00", "orderCount": "369"}}}),
        ("message.tool.appended", {"toolCallId": "call-1", "projection": projection}),
        ("model.request.started", {"attemptId": "run-1:model:2", "round": 2, "toolChoice": "none", "messages": [
            {"role": "assistant", "content": None, "tool_calls": [{"id": "call-1", "type": "function",
             "function": {"name": "get_sales_metrics", "arguments": __import__("json").dumps({"currentPeriod": period})}}]},
            {"role": "tool", "tool_call_id": "call-1", "content": __import__("json").dumps(projection, separators=(",", ":"))}
        ]}),
        ("model.request.completed", {"attemptId": "run-1:model:2", "responseId": "r2", "model": "deepseek-flash-v2", "latencyMs": 15}),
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
    (lambda trace, ledger: trace[3]["data"].update(toolCallId="forged"), "FAIL"),
    (lambda trace, ledger: trace[11]["data"].pop("rawFinalContent"), "NOT_VERIFIED"),
    (lambda trace, ledger: trace[12]["data"].update(status="failed"), "FAIL"),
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


@pytest.mark.parametrize("mutate", [
    lambda trace: trace[8]["data"].update(toolCallId="other"),
    lambda trace: trace[9]["data"]["messages"][1].update(content="{\"status\":\"ok\"}"),
])
def test_ev11_requires_matching_tool_message_id_and_projection(mutate) -> None:
    case, trace, ledger = _real_evidence()
    mutate(trace)
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-11").status == "FAIL"


def test_ev09_and_ev14_separate_golden_period_from_evidence_consistency() -> None:
    case, trace, ledger = _real_evidence()
    shifted = {"start": "2026-11-01T00:00:00+08:00", "endExclusive": "2026-12-01T00:00:00+08:00"}
    trace[7]["data"]["evidence"]["context"]["currentPeriod"] = shifted
    final = trace[11]["data"]["finalSalesAnswer"]
    final["currentPeriod"] = shifted
    trace[11]["data"]["rawFinalContent"] = json.dumps(final, separators=(",", ":"))
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-09").status == "FAIL"
    assert next(item for item in report.checks if item.check_id == "EV-14").status == "PASS"


@pytest.mark.parametrize("which, value", [
    (0, None), (1, None), (0, ""), (1, 123), (0, "secret model"), (0, "sk-live-token"),
])
def test_ev18_requires_two_safe_supplier_model_evidence(which, value) -> None:
    case, trace, ledger = _real_evidence()
    completions = [item for item in trace if item["event"] == "model.request.completed"]
    if value is None:
        completions[which]["data"].pop("model", None)
    else:
        completions[which]["data"]["model"] = value
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "NOT_VERIFIED"


def test_ev18_missing_latency_is_not_verified() -> None:
    case, trace, ledger = _real_evidence()
    next(item for item in trace if item["event"] == "tool.execution.completed")["data"].pop("latencyMs")
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "NOT_VERIFIED"


def test_ev18_boolean_latency_is_not_verified() -> None:
    case, trace, ledger = _real_evidence()
    next(item for item in trace if item["event"] == "tool.execution.completed")["data"]["latencyMs"] = True
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "NOT_VERIFIED"


@pytest.mark.parametrize("mutation", [
    lambda trace: next(item for item in trace if item["event"] == "model.request.completed")["data"].update(attemptId="run-1:model:2"),
    lambda trace: trace.append({**next(item for item in trace if item["event"] == "model.request.completed"),
                               "sequence": len(trace) + 1}),
])
def test_ev18_rejects_duplicate_or_wrong_model_attempts(mutation) -> None:
    case, trace, ledger = _real_evidence()
    mutation(trace)
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "FAIL"


def test_ev18_structural_contradiction_dominates_missing_model() -> None:
    case, trace, ledger = _real_evidence()
    completions = [item for item in trace if item["event"] == "model.request.completed"]
    completions[0]["data"].pop("model")
    completions[0]["data"]["attemptId"] = "run-1:model:2"
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "FAIL"


@pytest.mark.parametrize("keep", [0, 1])
def test_ev18_missing_completion_event_is_not_verified(keep) -> None:
    case, trace, ledger = _real_evidence()
    kept, reduced = 0, []
    for item in trace:
        if item["event"] == "model.request.completed":
            if kept < keep:
                reduced.append(item)
                kept += 1
        else:
            reduced.append(item)
    for sequence, item in enumerate(reduced, 1):
        item["sequence"] = sequence
    trace[:] = reduced
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "NOT_VERIFIED"


def _renumber(trace) -> None:
    for sequence, item in enumerate(trace, 1):
        item["sequence"] = sequence


def test_ev18_completion_before_same_attempt_start_is_fail() -> None:
    case, trace, ledger = _real_evidence()
    completion_index = next(i for i, item in enumerate(trace)
                            if item["event"] == "model.request.completed"
                            and item["data"].get("attemptId") == "run-1:model:1")
    completion = trace.pop(completion_index)
    start_index = next(i for i, item in enumerate(trace)
                       if item["event"] == "model.request.started"
                       and item["data"].get("attemptId") == "run-1:model:1")
    trace.insert(start_index, completion)
    _renumber(trace)
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "FAIL"


def test_ev18_wrong_order_with_missing_model_remains_fail() -> None:
    case, trace, ledger = _real_evidence()
    completion_index = next(i for i, item in enumerate(trace)
                            if item["event"] == "model.request.completed"
                            and item["data"].get("attemptId") == "run-1:model:1")
    completion = trace.pop(completion_index)
    completion["data"].pop("model")
    start_index = next(i for i, item in enumerate(trace)
                       if item["event"] == "model.request.started"
                       and item["data"].get("attemptId") == "run-1:model:1")
    trace.insert(start_index, completion)
    _renumber(trace)
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "FAIL"


def test_ev18_reverse_completion_order_with_missing_model_is_fail() -> None:
    case, trace, ledger = _real_evidence()
    first_index = next(i for i, item in enumerate(trace)
                       if item["event"] == "model.request.completed"
                       and item["data"].get("attemptId") == "run-1:model:1")
    second_index = next(i for i, item in enumerate(trace)
                        if item["event"] == "model.request.completed"
                        and item["data"].get("attemptId") == "run-1:model:2")
    first, second = trace[first_index], trace[second_index]
    trace[first_index], trace[second_index] = second, first
    trace[first_index]["data"].pop("model")
    _renumber(trace)
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "FAIL"


def test_ev18_wrong_start_attempt_with_missing_model_is_fail() -> None:
    case, trace, ledger = _real_evidence()
    start = next(item for item in trace if item["event"] == "model.request.started")
    start["data"]["attemptId"] = "run-1:model:2"
    completion = next(item for item in trace if item["event"] == "model.request.completed")
    completion["data"].pop("model")
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "FAIL"


def test_ev18_missing_start_event_is_not_verified() -> None:
    case, trace, ledger = _real_evidence()
    trace[:] = [item for item in trace if not (
        item["event"] == "model.request.started"
        and item["data"].get("attemptId") == "run-1:model:1"
    )]
    _renumber(trace)
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "NOT_VERIFIED"


def test_ev18_only_missing_first_completion_is_not_verified() -> None:
    case, trace, ledger = _real_evidence()
    trace[:] = [item for item in trace if not (
        item["event"] == "model.request.completed"
        and item["data"].get("attemptId") == "run-1:model:1"
    )]
    _renumber(trace)
    report = evaluate_trace(case, "run-1", trace, ledger, security_verified=True)
    assert next(item for item in report.checks if item.check_id == "EV-18").status == "NOT_VERIFIED"
