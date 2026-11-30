from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Iterable

from app.contracts import ContractError, EvaluationCheck, EvaluationReport, strict_json_loads
from app.tools import parse_timestamp
import re


REQUIRED_GATES = tuple(f"EV-{number:02d}" for number in range(1, 19))
STATUSES = {"PASS", "FAIL", "NOT_VERIFIED"}
_MODEL_ID = re.compile(r"^deepseek-[a-z0-9][a-z0-9._:-]{0,63}$")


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
    model_completions = by_event.get("model.request.completed", [])
    model_starts = by_event.get("model.request.started", [])
    final_response = model_responses[-1] if model_responses else None
    completed = one("run.completed")

    def period_matches(actual: dict, wanted: dict | None = None) -> bool:
        wanted = expected["currentPeriod"] if wanted is None else wanted
        try:
            return (parse_timestamp(actual["start"]) == parse_timestamp(wanted["start"])
                    and parse_timestamp(actual["endExclusive"]) == parse_timestamp(wanted["endExclusive"]))
        except (KeyError, ContractError, TypeError):
            return False

    def args_valid(data: dict) -> bool:
        arguments = data.get("arguments")
        return isinstance(arguments, dict) and set(arguments) == {"currentPeriod"} \
            and period_matches(arguments["currentPeriod"])

    def model2_received_projection(value: tuple[dict, dict]) -> bool:
        request, appended = value
        if request.get("round") != 2:
            return False
        for message in request.get("messages", []):
            if not isinstance(message, dict) or message.get("role") != "tool":
                continue
            if message.get("tool_call_id") != appended.get("toolCallId"):
                continue
            try:
                return strict_json_loads(message.get("content", "")) == appended.get("projection")
            except ContractError:
                return False
        return False

    def evidence_matches_expected(value: dict) -> bool:
        if not isinstance(value, dict):
            return False
        context, current = value.get("context"), value.get("current")
        if not isinstance(context, dict) or not isinstance(current, dict):
            return False
        try:
            actual_amount, expected_amount = current["salesAmount"], expected["salesAmount"]
            if not isinstance(actual_amount, str) or not isinstance(expected_amount, str):
                return False
            amount_ok = Decimal(actual_amount).is_finite() and Decimal(expected_amount).is_finite() \
                and Decimal(actual_amount) == Decimal(expected_amount)
        except (KeyError, InvalidOperation, TypeError):
            return False
        return (amount_ok and isinstance(current.get("orderCount"), str)
                and current["orderCount"] == expected["orderCount"]
                and isinstance(context.get("currency"), str) and context["currency"] == expected["currency"]
                and isinstance(context.get("metric"), str) and context["metric"] == expected["metric"]
                and period_matches(context.get("currentPeriod", {})))

    def evidence_matches_final(value: tuple[dict, dict]) -> bool:
        answer, accepted = value
        if not isinstance(answer, dict) or not isinstance(accepted, dict):
            return False
        context, current = accepted.get("context"), accepted.get("current")
        if not isinstance(context, dict) or not isinstance(current, dict) or not isinstance(answer, dict):
            return False
        try:
            answer_amount, evidence_amount = answer["salesAmount"], current["salesAmount"]
            if not isinstance(answer_amount, str) or not isinstance(evidence_amount, str):
                return False
            amount_ok = Decimal(answer_amount).is_finite() and Decimal(evidence_amount).is_finite() \
                and Decimal(answer_amount) == Decimal(evidence_amount)
        except (KeyError, InvalidOperation, TypeError):
            return False
        evidence_period = context.get("currentPeriod")
        return (amount_ok and isinstance(answer.get("orderCount"), str)
                and isinstance(current.get("orderCount"), str)
                and answer["orderCount"] == current["orderCount"]
                and isinstance(answer.get("currency"), str)
                and answer["currency"] == context.get("currency")
                and isinstance(answer.get("metric"), str)
                and answer["metric"] == context.get("metric")
                and period_matches(answer.get("currentPeriod", {}), evidence_period)
                and isinstance(evidence_period, dict))

    consumed = ledger.get("consumedAttempts") if isinstance(ledger, dict) else None
    run_consumed = [item for item in consumed or [] if item.get("runId") == run_id]
    model_count = sum(item.get("kind") == "model" for item in run_consumed)
    tool_count = sum(item.get("kind") == "tool" for item in run_consumed)
    calls = [item.get("toolCallId") for item in by_event.get("tool.call.proposed", [])]
    model_identity_missing = len(model_completions) < 2 or any(
        not isinstance(item.get("model"), str) or not _MODEL_ID.fullmatch(item["model"])
        for item in model_completions[:2]
    )
    latency_missing = (not isinstance(tool_completed, dict)
                       or type(tool_completed.get("latencyMs")) is not int
                       or tool_completed.get("latencyMs") < 0
                       or any(type(item.get("latencyMs")) is not int or item.get("latencyMs") < 0
                              for item in model_completions[:2]))
    model_attempts = [item.get("attemptId") for item in model_completions]
    start_attempts = [item.get("attemptId") for item in model_starts]
    expected_attempts = [f"{run_id}:model:1", f"{run_id}:model:2"]
    start_position: dict[str, int] = {}
    duplicate_start = False
    for position, record in enumerate(trace):
        if record.get("event") != "model.request.started":
            continue
        attempt = record.get("data", {}).get("attemptId")
        if attempt in start_position:
            duplicate_start = True
        else:
            start_position[attempt] = position
    completion_position: dict[str, int] = {}
    duplicate_completion = False
    for position, record in enumerate(trace):
        if record.get("event") != "model.request.completed":
            continue
        attempt = record.get("data", {}).get("attemptId")
        if attempt in completion_position:
            duplicate_completion = True
        else:
            completion_position[attempt] = position
    start_indices = [expected_attempts.index(attempt) for attempt in start_attempts
                     if attempt in expected_attempts]
    start_shape_invalid = (len(start_attempts) > 2
                           or len(start_indices) != len(start_attempts)
                           or len(set(start_indices)) != len(start_indices)
                           or start_indices != sorted(start_indices))
    completion_indices = [expected_attempts.index(attempt) for attempt in model_attempts
                          if attempt in expected_attempts]
    completion_order_invalid = completion_indices != sorted(completion_indices)
    pair_order_invalid = any(
        attempt in start_position and attempt in completion_position
        and completion_position[attempt] <= start_position[attempt]
        for attempt in expected_attempts
    )
    completion_shape_invalid = (len(model_completions) > 2 or duplicate_completion
                                or any(attempt not in expected_attempts for attempt in model_attempts)
                                or completion_order_invalid)
    structural_invalid = (trace_valid is not True or len(calls) != 1 or completed is None
                          or duplicate_start or start_shape_invalid or completion_shape_invalid
                          or pair_order_invalid)
    evidence_incomplete = model_identity_missing or latency_missing or len(start_attempts) < 2
    ev18_fact = None if evidence_incomplete and not structural_invalid else trace_valid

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
               lambda value: isinstance(value.get("evidence"), dict) and evidence_matches_expected(value["evidence"])),
        result("EV-10", "matching tool_call_id", (proposed, tool_message) if proposed and tool_message else None,
               lambda value: value[0].get("toolCallId") == value[1].get("toolCallId")),
        result("EV-11", "Model2 received current projection", (second_request, tool_message) if second_request and tool_message else None,
               model2_received_projection),
        result("EV-12", "Model2 emitted no tool call", final_response,
               lambda value: value.get("toolCalls") == [] and value.get("finalSalesAnswer") is not None),
        result("EV-13", "strict original final JSON",
               final_response if final_response and isinstance(final_response.get("rawFinalContent"), str) else None,
               lambda value: isinstance(value.get("rawFinalContent"), str)
               and isinstance(value.get("finalSalesAnswer"), dict)
               and validate_raw_final_content(value["rawFinalContent"], value["finalSalesAnswer"])),
        result("EV-14", "final answer equals actual evidence", (final_response, evidence) if final_response and evidence else None,
               lambda value: evidence_matches_final((value[0].get("finalSalesAnswer", {}), value[1].get("evidence", {})))),
        result("EV-15", "within 2M/1T budget", run_consumed if consumed is not None else None,
               lambda _value: model_count <= 2 and tool_count <= 1),
        result("EV-16", "independent security and deadline evidence", security_verified,
               lambda value: value is True),
        result("EV-17", "completed and publishable", completed,
               lambda value: value.get("status") == "completed" and model_count == 2 and tool_count == 1),
        result("EV-18", "ordered complete trace", ev18_fact,
               lambda value: value is True and len(calls) == 1 and completed is not None
               and len(model_completions) == 2
               and start_attempts == [f"{run_id}:model:1", f"{run_id}:model:2"]
               and model_attempts == [f"{run_id}:model:1", f"{run_id}:model:2"]
               and not duplicate_start and not start_shape_invalid
               and not completion_shape_invalid and not pair_order_invalid
               and all(isinstance(item.get("model"), str) and item["model"] for item in model_completions)),
    ]
    return evaluate_checks(case["caseId"], run_id, checks)
