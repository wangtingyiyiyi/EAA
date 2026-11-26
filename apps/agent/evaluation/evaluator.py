from __future__ import annotations

from typing import Iterable

from app.contracts import ContractError, EvaluationCheck, EvaluationReport, strict_json_loads
from app.tools import parse_timestamp


REQUIRED_GATES = tuple(f"EV-{number:02d}" for number in range(1, 19))
STATUSES = {"PASS", "FAIL", "NOT_VERIFIED"}


def validate_raw_final_content(raw: str, parsed: dict) -> bool:
    try:
        value = strict_json_loads(raw)
    except ContractError:
        return False
    return isinstance(value, dict) and set(value) == {
        "metric", "currency", "currentPeriod", "salesAmount", "orderCount"
    } and value == parsed


def evaluate_checks(case_id: str, run_id: str, checks: Iterable[EvaluationCheck]) -> EvaluationReport:
    items = tuple(checks)
    ids = [item.check_id for item in items]
    malformed = (len(items) != 18 or len(set(ids)) != len(ids)
                 or set(ids) != set(REQUIRED_GATES)
                 or any(item.status not in STATUSES for item in items))
    if malformed:
        status = "NOT_VERIFIED"
    elif any(item.status == "FAIL" for item in items):
        status = "FAIL"
    elif any(item.status == "NOT_VERIFIED" for item in items):
        status = "NOT_VERIFIED"
    else:
        status = "PASS"
    return EvaluationReport(case_id, run_id, status, items)


def evaluate_trace(case: dict, run_id: str, trace: list[dict], ledger: dict,
                   *, security_verified: bool) -> EvaluationReport:
    """Evaluate persisted facts; event self-reported validation labels are ignored."""
    by_event: dict[str, list[dict]] = {}
    trace_valid: bool | None = True if trace else None
    for index, record in enumerate(trace, 1):
        trace_valid = bool(trace_valid) and (record.get("runId") == run_id and record.get("sequence") == index)
        by_event.setdefault(record.get("event", ""), []).append(record.get("data", {}))

    def one(event: str, index: int = 0):
        values = by_event.get(event, [])
        return values[index] if len(values) > index else None

    def result(gate: str, expected: str, fact, predicate, *, missing="NOT_VERIFIED"):
        if fact is None:
            status, observed = missing, "missing"
        else:
            passed = bool(predicate(fact))
            status, observed = ("PASS" if passed else "FAIL"), ("matched" if passed else "contradicted")
        return EvaluationCheck(gate, status, expected, observed, None)

    expected = case["expected"]
    first_request, second_request = one("model.request.started", 0), one("model.request.started", 1)
    config = one("config.validated")
    proposed = one("tool.call.proposed")
    tool_started, tool_completed = one("tool.execution.started"), one("tool.execution.completed")
    response = one("tool.response.validated")
    evidence = one("evidence.accepted")
    tool_message = one("message.tool.appended")
    model_responses = by_event.get("model.response.validated", [])
    final_response = model_responses[-1] if model_responses else None
    completed = one("run.completed")

    def period_matches(actual: dict) -> bool:
        wanted = expected["currentPeriod"]
        try:
            return (parse_timestamp(actual["start"]) == parse_timestamp(wanted["start"])
                    and parse_timestamp(actual["endExclusive"]) == parse_timestamp(wanted["endExclusive"]))
        except (KeyError, ContractError, TypeError):
            return False

    def args_valid(data: dict) -> bool:
        arguments = data.get("arguments")
        return isinstance(arguments, dict) and set(arguments) == {"currentPeriod"} \
            and period_matches(arguments["currentPeriod"])

    consumed = ledger.get("consumedAttempts") if isinstance(ledger, dict) else None
    run_consumed = [item for item in consumed or [] if item.get("runId") == run_id]
    model_count = sum(item.get("kind") == "model" for item in run_consumed)
    tool_count = sum(item.get("kind") == "tool" for item in run_consumed)
    calls = [item.get("toolCallId") for item in by_event.get("tool.call.proposed", [])]

    checks = [
        result("EV-01", "real model and persisted attempt", (config, run_consumed) if config and consumed is not None else None,
               lambda value: value[0].get("executionMode") == "real" and model_count >= 1),
        result("EV-02", "first tool_choice auto", first_request,
               lambda value: value.get("round") == 1 and value.get("toolChoice") == "auto"),
        result("EV-03", "autonomous get_sales_metrics", proposed,
               lambda value: value.get("toolName") == "get_sales_metrics"),
        result("EV-04", "minimal valid arguments", proposed, args_valid),
        result("EV-05", "independent expected period", proposed,
               lambda value: args_valid(value)),
        result("EV-06", "fixed scope and no baseline", tool_started,
               lambda value: isinstance(value.get("request"), dict)
               and value["request"].get("scope") == {}
               and "baselinePeriod" not in value["request"]),
        result("EV-07", "real fixed Node route", (tool_started, tool_completed) if tool_started and tool_completed else None,
               lambda value: value[0].get("route") == "/internal/tools/get_sales_metrics"
               and value[1].get("httpStatus") == 200),
        result("EV-08", "complete valid Node DTO", response,
               lambda value: isinstance(value.get("response"), dict)
               and value["response"].get("status") == "ok"
               and value["response"].get("tool") == "get_sales_metrics"),
        result("EV-09", "tool equals independent expected", evidence,
               lambda value: isinstance(value.get("evidence"), dict)
               and value["evidence"].get("salesAmount") == expected["salesAmount"]
               and value["evidence"].get("orderCount") == expected["orderCount"]
               and value["evidence"].get("currency") == expected["currency"]
               and period_matches(value["evidence"]["currentPeriod"])),
        result("EV-10", "matching tool_call_id", (proposed, tool_message) if proposed and tool_message else None,
               lambda value: value[0].get("toolCallId") == value[1].get("toolCallId")),
        result("EV-11", "Model2 received current projection", (second_request, tool_message) if second_request and tool_message else None,
               lambda value: value[0].get("round") == 2 and value[1].get("projection") in value[0].get("messages", [])),
        result("EV-12", "Model2 emitted no tool call", final_response,
               lambda value: value.get("toolCalls") == [] and value.get("finalSalesAnswer") is not None),
        result("EV-13", "strict original final JSON",
               final_response if final_response and isinstance(final_response.get("rawFinalContent"), str) else None,
               lambda value: isinstance(value.get("rawFinalContent"), str)
               and isinstance(value.get("finalSalesAnswer"), dict)
               and validate_raw_final_content(value["rawFinalContent"], value["finalSalesAnswer"])),
        result("EV-14", "final answer equals actual evidence", (final_response, evidence) if final_response and evidence else None,
               lambda value: value[0].get("finalSalesAnswer", {}).get("salesAmount") == value[1].get("evidence", {}).get("salesAmount")
               and value[0].get("finalSalesAnswer", {}).get("orderCount") == value[1].get("evidence", {}).get("orderCount")),
        result("EV-15", "within 2M/1T budget", run_consumed if consumed is not None else None,
               lambda _value: model_count <= 2 and tool_count <= 1),
        result("EV-16", "independent security and deadline evidence", security_verified,
               lambda value: value is True),
        result("EV-17", "completed and publishable", completed,
               lambda value: value.get("status") == "completed" and model_count == 2 and tool_count == 1),
        result("EV-18", "ordered complete trace", trace_valid,
               lambda value: value is True and len(calls) == 1 and completed is not None),
    ]
    return evaluate_checks(case["caseId"], run_id, checks)
