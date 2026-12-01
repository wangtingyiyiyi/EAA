from __future__ import annotations

from dataclasses import dataclass
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Callable
from zoneinfo import ZoneInfo

from .contracts import ContractError, Period, SalesEvidence, ToolCall, strict_json_loads


TOOL_NAME = "get_sales_metrics"
TOOL_DEFINITION: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": TOOL_NAME,
        "description": "查询指定统计期间的整体已支付销售额、订单数量和平均客单价。仅支持单个明确的统计期间，不支持区域筛选或期间对比。自然月边界按 Asia/Shanghai 时区确定。",
        "parameters": {
            "type": "object",
            "properties": {"currentPeriod": {
                "type": "object",
                "properties": {
                    "start": {"type": "string", "description": "统计期间起点，包含该时间点，必须为带明确时区的 ISO 8601 时间戳。"},
                    "endExclusive": {"type": "string", "description": "统计期间结束点，不包含该时间点，必须为带明确时区的 ISO 8601 时间戳。"},
                },
                "required": ["start", "endExclusive"],
                "additionalProperties": False,
            }},
            "required": ["currentPeriod"],
            "additionalProperties": False,
        },
    },
}

MONTH_TOOL_DEFINITION: dict[str, Any] = {
    "type": "function",
    "function": {
        "name": TOOL_NAME,
        "description": "查询全公司单月已支付销售额和订单数。服务器根据演示数据基准计算实际统计期间。",
        "parameters": {
            "type": "object",
            "properties": {"periodIntent": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": ["current_month", "previous_month", "explicit_month"]},
                    "year": {"type": "integer", "description": "仅 explicit_month 提供四位年份"},
                    "month": {"type": "integer", "minimum": 1, "maximum": 12, "description": "仅 explicit_month 提供月份"},
                },
                "required": ["kind"],
                "additionalProperties": False,
            }},
            "required": ["periodIntent"],
            "additionalProperties": False,
        },
    },
}


@dataclass(frozen=True)
class MonthIntent:
    kind: str
    year: int | None = None
    month: int | None = None

    def as_wire(self) -> dict[str, Any]:
        if self.kind == "explicit_month":
            return {"kind": self.kind, "year": self.year, "month": self.month}
        return {"kind": self.kind}


def sales_request(selection: Period | MonthIntent) -> dict[str, Any]:
    field = "periodIntent" if isinstance(selection, MonthIntent) else "currentPeriod"
    return {"scope": {}, field: selection.as_wire()}


_STAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$")
_MONEY = re.compile(r"^(0|[1-9][0-9]*)\.[0-9]{2}$")
_COUNT = re.compile(r"^(0|[1-9][0-9]*)$")
_UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$")


def parse_timestamp(value: Any) -> datetime:
    if not isinstance(value, str) or not _STAMP.fullmatch(value):
        raise ContractError("Timestamp requires explicit ISO 8601 timezone")
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ContractError("Invalid timestamp") from error
    if stamp.tzinfo is None:
        raise ContractError("Timestamp requires timezone")
    return stamp


def validate_tool_arguments(raw: str) -> Period:
    value = strict_json_loads(raw)
    if not isinstance(value, dict) or set(value) != {"currentPeriod"}:
        raise ContractError("Tool arguments must contain only currentPeriod")
    period = value["currentPeriod"]
    if not isinstance(period, dict) or set(period) != {"start", "endExclusive"}:
        raise ContractError("currentPeriod has invalid fields")
    start_text, end_text = period["start"], period["endExclusive"]
    start, end = parse_timestamp(start_text), parse_timestamp(end_text)
    if start >= end:
        raise ContractError("Period is empty or reversed")
    shanghai = ZoneInfo("Asia/Shanghai")
    local_start, local_end = start.astimezone(shanghai), end.astimezone(shanghai)
    if local_start.day != 1 or local_start.hour or local_start.minute or local_start.second or local_start.microsecond:
        raise ContractError("Period must begin at a Shanghai month boundary")
    if local_end.day != 1 or local_end.hour or local_end.minute or local_end.second or local_end.microsecond:
        raise ContractError("Period must end at a Shanghai month boundary")
    next_year = local_start.year + (1 if local_start.month == 12 else 0)
    next_month = 1 if local_start.month == 12 else local_start.month + 1
    if (local_end.year, local_end.month) != (next_year, next_month):
        raise ContractError("Period must be one natural Shanghai month")
    return Period(start=start_text, end_exclusive=end_text)


def _validate_month_arguments(raw: str) -> MonthIntent:
    value = _object(strict_json_loads(raw), {"periodIntent"}, "month arguments")["periodIntent"]
    if not isinstance(value, dict):
        raise ContractError("Invalid period intent")
    kind = value.get("kind")
    if kind in ("current_month", "previous_month") and set(value) == {"kind"}:
        return MonthIntent(kind)
    if kind == "explicit_month" and set(value) == {"kind", "year", "month"}:
        year, month = value["year"], value["month"]
        if type(year) is int and 1900 <= year <= 9998 and type(month) is int and 1 <= month <= 12:
            return MonthIntent(kind, year, month)
    raise ContractError("Invalid period intent")


def _expected_window(intent: MonthIntent, reference: datetime) -> tuple[datetime, datetime]:
    shanghai = ZoneInfo("Asia/Shanghai")
    reference = reference.astimezone(shanghai)
    year, month = reference.year, reference.month
    if intent.kind == "current_month":
        return reference.replace(day=1, hour=0, minute=0, second=0, microsecond=0), reference
    if intent.kind == "previous_month":
        year, month = (year - 1, 12) if month == 1 else (year, month - 1)
    else:
        year, month = intent.year, intent.month
    start = datetime(year, month, 1, tzinfo=shanghai)
    next_year, next_month = (year + 1, 1) if month == 12 else (year, month + 1)
    return start, datetime(next_year, next_month, 1, tzinfo=shanghai)


def validate_tool_batch(calls: tuple[ToolCall, ...], *, relative_months: bool = False) -> tuple[ToolCall, Period | MonthIntent]:
    if len(calls) != 1:
        raise ContractError("Exactly one tool call is required")
    call = calls[0]
    if not call.id.strip() or call.name != TOOL_NAME:
        raise ContractError("Tool call is not allowed")
    return call, (_validate_month_arguments(call.arguments) if relative_months else validate_tool_arguments(call.arguments))


def _object(value: Any, keys: set[str], name: str) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != keys:
        raise ContractError(f"Invalid {name} object")
    return value


def _money(value: Any, name: str, nullable: bool = False) -> str | None:
    if nullable and value is None:
        return None
    if not isinstance(value, str) or not _MONEY.fullmatch(value):
        raise ContractError(f"Invalid {name}")
    return value


def build_sales_evidence(raw: str, http_status: int, requested: Period | MonthIntent, tool_call_id: str) -> SalesEvidence:
    value = strict_json_loads(raw)
    if http_status != 200:
        raise ContractError("Gateway did not return a successful business result")
    root = _object(value, {"status", "tool", "context", "current", "baseline", "change", "matching", "warnings"}, "success")
    if root["status"] != "ok" or root["tool"] != TOOL_NAME or root["baseline"] is not None or root["change"] is not None:
        raise ContractError("Invalid success invariants")
    context = _object(root["context"], {
        "analysisId", "analysisAsOf", "datasetVersion", "metricDefinitionVersion", "calculationVersion",
        "timezone", "currency", "metric", "scope", "comparisonMode", "comparisonBasis", "currentPeriod",
        "baselinePeriod", "baselineTruncated", "coverageStatus",
    }, "context")
    current = _object(root["current"], {"salesAmount", "orderCount", "averageOrderValue"}, "current")
    matching = _object(root["matching"], {"current", "baseline"}, "matching")
    period = _object(context["currentPeriod"], {"start", "endExclusive"}, "currentPeriod")
    if not isinstance(context["analysisId"], str) or not _UUID.fullmatch(context["analysisId"]):
        raise ContractError("Invalid analysisId")
    analysis_as_of = parse_timestamp(context["analysisAsOf"])
    start, end = parse_timestamp(period["start"]), parse_timestamp(period["endExclusive"])
    expected = (_expected_window(requested, analysis_as_of) if isinstance(requested, MonthIntent)
                else (parse_timestamp(requested.start), parse_timestamp(requested.end_exclusive)))
    if start >= end or (start, end) != expected:
        raise ContractError("Response period differs from request")
    if end > analysis_as_of:
        raise ContractError("Response period exceeds analysisAsOf")
    if context["scope"] != {} or context["comparisonMode"] != "single" or context["comparisonBasis"] is not None:
        raise ContractError("Invalid comparison context")
    if context["baselinePeriod"] is not None or context["baselineTruncated"] is not False or context["coverageStatus"] != "complete":
        raise ContractError("Invalid coverage or baseline context")
    if context["timezone"] != "Asia/Shanghai" or context["currency"] != "CNY" or context["metric"] != "paid_sales_amount":
        raise ContractError("Invalid metric context")
    for name in ("datasetVersion", "metricDefinitionVersion", "calculationVersion"):
        if not isinstance(context[name], str) or not context[name].strip():
            raise ContractError("Missing version evidence")
    sales = _money(current["salesAmount"], "salesAmount")
    order_count = current["orderCount"]
    if not isinstance(order_count, str) or not _COUNT.fullmatch(order_count):
        raise ContractError("Invalid orderCount")
    aov = _money(current["averageOrderValue"], "averageOrderValue", nullable=True)
    count = int(order_count)
    expected_matching = "no_matching_orders" if count == 0 else "has_orders"
    if matching != {"current": expected_matching, "baseline": None}:
        raise ContractError("Matching status does not agree with orderCount")
    if count == 0:
        if sales != "0.00" or aov is not None:
            raise ContractError("Zero-order metrics are inconsistent")
    else:
        expected_aov = (Decimal(sales) / Decimal(count)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if aov is None or Decimal(aov) != expected_aov:
            raise ContractError("Average order value is inconsistent")
    warnings = root["warnings"]
    if not isinstance(warnings, list) or any(not isinstance(item, str) for item in warnings):
        raise ContractError("Invalid warnings")
    return SalesEvidence(
        analysis_id=context["analysisId"], analysis_as_of=context["analysisAsOf"],
        dataset_version=context["datasetVersion"], metric_definition_version=context["metricDefinitionVersion"],
        calculation_version=context["calculationVersion"],
        current_period=Period(period["start"], period["endExclusive"]), timezone=context["timezone"],
        currency=context["currency"], metric=context["metric"], coverage_status=context["coverageStatus"],
        sales_amount=sales, order_count=order_count, average_order_value=aov,
        matching=matching["current"], warnings=tuple(warnings), tool_call_id=tool_call_id,
    )


def evidence_projection(evidence: SalesEvidence) -> dict[str, Any]:
    safe_warnings = [value for value in evidence.warnings if value in {
        "SALES_RATE_BASELINE_ZERO", "ORDER_COUNT_RATE_BASELINE_ZERO", "AVERAGE_ORDER_VALUE_CHANGE_UNAVAILABLE"
    }]
    return {
        "status": "ok", "tool": TOOL_NAME,
        "context": {
            "analysisAsOf": evidence.analysis_as_of, "timezone": evidence.timezone,
            "currency": evidence.currency, "metric": evidence.metric, "scope": {},
            "comparisonMode": "single", "currentPeriod": evidence.current_period.as_wire(),
            "coverageStatus": evidence.coverage_status,
        },
        "current": {"salesAmount": evidence.sales_amount, "orderCount": evidence.order_count,
                    "averageOrderValue": evidence.average_order_value},
        "matching": {"current": evidence.matching}, "warnings": safe_warnings,
    }


class SalesAdapter:
    def __init__(self, execute: Callable[[dict[str, Any]], tuple[int, str]]):
        self._execute = execute

    def execute(self, period: Period, tool_call_id: str) -> SalesEvidence:
        status, raw = self._execute({"scope": {}, "currentPeriod": period.as_wire()})
        return build_sales_evidence(raw, status, period, tool_call_id)
