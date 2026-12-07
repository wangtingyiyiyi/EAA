from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
import re
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP, localcontext
from typing import Any, Callable
from zoneinfo import ZoneInfo

from .contracts import ContractError, Period, SalesComparison, SalesEvidence, ToolCall, strict_json_loads, RegionRankingEvidence, RegionRankingIntent


TOOL_NAME = "get_sales_metrics"
RANKING_TOOL_NAME = "rank_regions"
RANKING_ROUTE = "/internal/tools/rank_regions"
RANKING_GATEWAY_TOOL = "analyze_sales_by_dimension"
QUARTER_TOOL_NAME = "compare_east_china_sales"
QUARTER_ROUTE = f"/internal/tools/{QUARTER_TOOL_NAME}"
BREAKDOWN_TOOL_NAME = "breakdown_east_china_sales"
BREAKDOWN_ROUTE = f"/internal/tools/{BREAKDOWN_TOOL_NAME}"
QUARTER_TOOL_DEFINITION = {
    "type": "function", "function": {
        "name": QUARTER_TOOL_NAME,
        "description": "核实华东本季度已支付销售额是否较上季度同期下降。无参数，服务端固定区域和期间。",
        "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
    },
}
BREAKDOWN_TOOL_DEFINITION = {
    "type": "function", "function": {
        "name": BREAKDOWN_TOOL_NAME,
        "description": "华东季度销售确有下降时，按首个工具结果指定的维度查询金额变动贡献。",
        "parameters": {
            "type": "object", "properties": {"dimension": {"type": "string", "enum": ["customer", "product"]}},
            "required": ["dimension"], "additionalProperties": False,
        },
    },
}
RANKING_TOOL_DEFINITION = {
    "type": "function",
    "function": {
        "name": RANKING_TOOL_NAME,
        "description": "查询本月全公司各区域已支付销售额，识别销售额最低区域及并列。",
        "parameters": {
            "type": "object", "properties": {"periodIntent": {
                "type": "object", "properties": {"kind": {"type": "string", "enum": ["current_month"]}},
                "required": ["kind"], "additionalProperties": False,
            }}, "required": ["periodIntent"], "additionalProperties": False,
        },
    },
}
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


V1_SALES_TOOL_DEFINITION = deepcopy(MONTH_TOOL_DEFINITION)
V1_SALES_TOOL_DEFINITION["function"]["description"] = "查询全公司单月销售或本月与上月同期的已支付销售额。服务器解析演示数据基准。"
V1_SALES_TOOL_DEFINITION["function"]["parameters"]["properties"]["periodIntent"]["properties"]["kind"]["enum"].append(
    "current_month_comparison"
)


@dataclass(frozen=True)
class MonthIntent:
    kind: str
    year: int | None = None
    month: int | None = None

    def as_wire(self) -> dict[str, Any]:
        if self.kind == "explicit_month":
            return {"kind": self.kind, "year": self.year, "month": self.month}
        return {"kind": self.kind}


@dataclass(frozen=True)
class QuarterIntent:
    pass


@dataclass(frozen=True)
class BreakdownIntent:
    comparison: SalesEvidence
    dimension: str


SalesSelection = Period | MonthIntent | RegionRankingIntent | QuarterIntent | BreakdownIntent


def sales_request(selection: SalesSelection) -> dict[str, Any]:
    if isinstance(selection, QuarterIntent):
        return {}
    if isinstance(selection, BreakdownIntent):
        return {"dimension": selection.dimension}
    if isinstance(selection, RegionRankingIntent):
        return {"periodIntent": selection.as_wire()}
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


def _validate_month_arguments(raw: str, *, allow_comparison: bool) -> MonthIntent:
    value = _object(strict_json_loads(raw), {"periodIntent"}, "month arguments")["periodIntent"]
    if not isinstance(value, dict):
        raise ContractError("Invalid period intent")
    kind = value.get("kind")
    kinds = ("current_month", "previous_month")
    if allow_comparison:
        kinds += ("current_month_comparison",)
    if kind in kinds and set(value) == {"kind"}:
        return MonthIntent(kind)
    if kind == "explicit_month" and set(value) == {"kind", "year", "month"}:
        year, month = value["year"], value["month"]
        if type(year) is int and 1900 <= year <= 9998 and type(month) is int and 1 <= month <= 12:
            return MonthIntent(kind, year, month)
    raise ContractError("Invalid period intent")


def expected_month_window(intent: MonthIntent, reference: datetime) -> tuple[datetime, datetime]:
    shanghai = ZoneInfo("Asia/Shanghai")
    reference = reference.astimezone(shanghai)
    year, month = reference.year, reference.month
    if intent.kind in {"current_month", "current_month_comparison"}:
        return reference.replace(day=1, hour=0, minute=0, second=0, microsecond=0), reference
    if intent.kind == "previous_month":
        year, month = (year - 1, 12) if month == 1 else (year, month - 1)
    else:
        year, month = intent.year, intent.month
    start = datetime(year, month, 1, tzinfo=shanghai)
    next_year, next_month = (year + 1, 1) if month == 12 else (year, month + 1)
    return start, datetime(next_year, next_month, 1, tzinfo=shanghai)


def validate_tool_batch(calls: tuple[ToolCall, ...], *, relative_months: bool = False,
                        allow_comparison: bool = False,
                        allow_ranking: bool = False,
                        allow_decline: bool = False) -> tuple[ToolCall, SalesSelection]:
    if len(calls) != 1:
        raise ContractError("Exactly one tool call is required")
    call = calls[0]
    if call.id.strip() and allow_decline and call.name == QUARTER_TOOL_NAME:
        if strict_json_loads(call.arguments) != {}:
            raise ContractError("Quarter comparison takes no arguments")
        return call, QuarterIntent()
    if call.id.strip() and allow_ranking and call.name == RANKING_TOOL_NAME:
        if strict_json_loads(call.arguments) != {"periodIntent": {"kind": "current_month"}}:
            raise ContractError("Ranking requires exactly the current-month intent")
        return call, RegionRankingIntent()
    if not call.id.strip() or call.name != TOOL_NAME:
        raise ContractError("Tool call is not allowed")
    if relative_months:
        return call, _validate_month_arguments(call.arguments, allow_comparison=allow_comparison)
    return call, validate_tool_arguments(call.arguments)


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


def _rounded(value: Decimal) -> str:
    rounded = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return "0.00" if rounded.is_zero() else format(rounded, ".2f")


def _validated_metrics(value: Any, matching: Any) -> tuple[str, str, str | None, Decimal | None]:
    metrics = _object(value, {"salesAmount", "orderCount", "averageOrderValue"}, "metrics")
    sales = _money(metrics["salesAmount"], "salesAmount")
    order_count = metrics["orderCount"]
    if not isinstance(order_count, str) or not _COUNT.fullmatch(order_count):
        raise ContractError("Invalid orderCount")
    count = int(order_count)
    if matching != ("has_orders" if count else "no_matching_orders"):
        raise ContractError("Matching status does not agree with orderCount")
    aov = _money(metrics["averageOrderValue"], "averageOrderValue", nullable=True)
    with localcontext() as arithmetic:
        arithmetic.prec = 80
        average = Decimal(sales) / count if count else None
        if aov != (_rounded(average) if average is not None else None) or not count and sales != "0.00":
            raise ContractError("Order metrics are inconsistent")
    return sales, order_count, aov, average


def _rate(current: Decimal, baseline: Decimal) -> str | None:
    return _rounded((current - baseline) * 100 / baseline) if baseline else None


def _quarter_start(reference: datetime) -> datetime:
    local = reference.astimezone(ZoneInfo("Asia/Shanghai"))
    month = ((local.month - 1) // 3) * 3 + 1
    return datetime(local.year, month, 1, tzinfo=local.tzinfo)


def _comparison(root: dict[str, Any], context: dict[str, Any], current: tuple, matching: dict,
                reference: datetime, start: datetime, end: datetime, *, quarter: bool = False) -> SalesComparison:
    baseline = _object(context["baselinePeriod"], {"start", "endExclusive"}, "baseline period")
    if quarter:
        natural_end = _quarter_start(reference)
        previous_year = natural_end.year - (natural_end.month == 1)
        expected_start = natural_end.replace(year=previous_year, month=(natural_end.month - 4) % 12 + 1)
    else:
        expected_start, natural_end = expected_month_window(MonthIntent("previous_month"), reference)
    proposed_end = expected_start + (end - start)
    truncated = proposed_end > natural_end
    basis = "previous_quarter_same_progress" if quarter else "previous_month_same_progress"
    if (context["comparisonBasis"] != basis or (quarter and truncated)
            or context["baselineTruncated"] is not truncated
            or parse_timestamp(baseline["start"]) != expected_start
            or parse_timestamp(baseline["endExclusive"]) != min(proposed_end, natural_end)):
        raise ContractError("Invalid same-progress comparison window")
    prior_sales, prior_orders, _, prior_aov = _validated_metrics(root["baseline"], matching["baseline"])
    supplied = _object(root["change"], {
        "salesAmount", "salesRatePercent", "orderCount", "orderCountRatePercent",
        "averageOrderValue", "averageOrderValueRatePercent",
    }, "change")
    with localcontext() as arithmetic:
        arithmetic.prec = 80
        sales, count, _, average = current
        current_amount, prior_amount = Decimal(sales), Decimal(prior_sales)
        both_averages = average is not None and prior_aov is not None
        change = {
            "salesAmount": _rounded(current_amount - prior_amount),
            "salesRatePercent": _rate(current_amount, prior_amount),
            "orderCount": str(int(count) - int(prior_orders)),
            "orderCountRatePercent": _rate(Decimal(count), Decimal(prior_orders)),
            "averageOrderValue": _rounded(average - prior_aov) if both_averages else None,
            "averageOrderValueRatePercent": _rate(average, prior_aov) if both_averages else None,
        }
    if supplied != change:
        raise ContractError("Comparison metrics do not reconcile")
    return SalesComparison(Period(baseline["start"], baseline["endExclusive"]), prior_sales,
                           change["salesAmount"], change["salesRatePercent"], truncated,
                           basis=basis, baseline_order_count=prior_orders if quarter else None)


def build_sales_evidence(raw: str, http_status: int, requested: Period | MonthIntent | QuarterIntent,
                         tool_call_id: str) -> SalesEvidence:
    value = strict_json_loads(raw)
    if http_status != 200:
        raise ContractError("Gateway did not return a successful business result")
    root = _object(value, {"status", "tool", "context", "current", "baseline", "change", "matching", "warnings"}, "success")
    quarter = isinstance(requested, QuarterIntent)
    is_comparison = quarter or isinstance(requested, MonthIntent) and requested.kind == "current_month_comparison"
    if root["status"] != "ok" or root["tool"] != TOOL_NAME:
        raise ContractError("Invalid success invariants")
    context = _object(root["context"], {
        "analysisId", "analysisAsOf", "datasetVersion", "metricDefinitionVersion", "calculationVersion",
        "timezone", "currency", "metric", "scope", "comparisonMode", "comparisonBasis", "currentPeriod",
        "baselinePeriod", "baselineTruncated", "coverageStatus",
    }, "context")
    matching = _object(root["matching"], {"current", "baseline"}, "matching")
    period = _object(context["currentPeriod"], {"start", "endExclusive"}, "currentPeriod")
    if not isinstance(context["analysisId"], str) or not _UUID.fullmatch(context["analysisId"]):
        raise ContractError("Invalid analysisId")
    analysis_as_of = parse_timestamp(context["analysisAsOf"])
    start, end = parse_timestamp(period["start"]), parse_timestamp(period["endExclusive"])
    if quarter:
        expected = (_quarter_start(analysis_as_of), analysis_as_of)
    elif isinstance(requested, MonthIntent):
        expected = expected_month_window(requested, analysis_as_of)
    else:
        expected = (parse_timestamp(requested.start), parse_timestamp(requested.end_exclusive))
    if start >= end or (start, end) != expected:
        raise ContractError("Response period differs from request")
    if end > analysis_as_of:
        raise ContractError("Response period exceeds analysisAsOf")
    region_id = None
    if quarter:
        region_id = _object(context["scope"], {"regionId"}, "East China scope")["regionId"]
        if not isinstance(region_id, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", region_id) or int(region_id) > 2**63 - 1:
            raise ContractError("Invalid East China region")
    if (not quarter and context["scope"] != {}) or context["comparisonMode"] != ("double" if is_comparison else "single"):
        raise ContractError("Invalid comparison context")
    if context["coverageStatus"] != "complete":
        raise ContractError("Invalid coverage context")
    if context["timezone"] != "Asia/Shanghai" or context["currency"] != "CNY" or context["metric"] != "paid_sales_amount":
        raise ContractError("Invalid metric context")
    for name in ("datasetVersion", "metricDefinitionVersion", "calculationVersion"):
        if not isinstance(context[name], str) or not context[name].strip():
            raise ContractError("Missing version evidence")
    current = _validated_metrics(root["current"], matching["current"])
    sales, order_count, aov, _ = current
    warnings = root["warnings"]
    if not isinstance(warnings, list) or any(not isinstance(item, str) for item in warnings):
        raise ContractError("Invalid warnings")
    comparison = None
    if is_comparison:
        comparison = _comparison(root, context, current, matching, analysis_as_of, start, end, quarter=quarter)
        if ("BASELINE_TRUNCATED" in warnings) != comparison.baseline_truncated:
            raise ContractError("Missing or unexpected baseline truncation warning")
    elif (context["comparisonBasis"] is not None or context["baselinePeriod"] is not None
          or context["baselineTruncated"] is not False or matching["baseline"] is not None
          or root["baseline"] is not None or root["change"] is not None):
        raise ContractError("Unexpected baseline in single-period result")
    dimension = None
    if quarter and comparison and comparison.sales_amount_delta.startswith("-"):
        # Compare order-count and AOV ratios without rounding either one. A decline
        # with no current orders has no current AOV and uses the customer view.
        prior_count = int(comparison.baseline_order_count)
        count = int(order_count)
        with localcontext() as arithmetic:
            arithmetic.prec = 80
            aov_weaker = count > 0 and Decimal(sales) * prior_count**2 < Decimal(comparison.baseline_sales_amount) * count**2
        dimension = "product" if aov_weaker else "customer"
    return SalesEvidence(
        analysis_id=context["analysisId"], analysis_as_of=context["analysisAsOf"],
        dataset_version=context["datasetVersion"], metric_definition_version=context["metricDefinitionVersion"],
        calculation_version=context["calculationVersion"],
        current_period=Period(period["start"], period["endExclusive"]), timezone=context["timezone"],
        currency=context["currency"], metric=context["metric"], coverage_status=context["coverageStatus"],
        sales_amount=sales, order_count=order_count, average_order_value=aov,
        matching=matching["current"], warnings=tuple(warnings), tool_call_id=tool_call_id, comparison=comparison,
        east_china_region_id=region_id, decline_dimension=dimension,
    )


def evidence_projection(evidence: SalesEvidence | RegionRankingEvidence) -> dict[str, Any]:
    if isinstance(evidence, RegionRankingEvidence):
        return evidence.as_projection()
    safe_warnings = [value for value in evidence.warnings if value in {
        "SALES_RATE_BASELINE_ZERO", "ORDER_COUNT_RATE_BASELINE_ZERO", "AVERAGE_ORDER_VALUE_CHANGE_UNAVAILABLE", "BASELINE_TRUNCATED"
    }]
    return {
        "status": "ok", "tool": TOOL_NAME,
        "context": {
            "analysisAsOf": evidence.analysis_as_of, "timezone": evidence.timezone,
            "currency": evidence.currency, "metric": evidence.metric, "scope": {},
            "comparisonMode": "double" if evidence.comparison else "single", "currentPeriod": evidence.current_period.as_wire(),
            "coverageStatus": evidence.coverage_status,
        },
        "current": {"salesAmount": evidence.sales_amount, "orderCount": evidence.order_count,
                    "averageOrderValue": evidence.average_order_value},
        "matching": {"current": evidence.matching}, "warnings": safe_warnings,
        **({"comparison": evidence.comparison.as_wire()} if evidence.comparison else {}),
    }


class SalesAdapter:
    def __init__(self, execute: Callable[[dict[str, Any]], tuple[int, str]]):
        self._execute = execute

    def execute(self, period: Period, tool_call_id: str) -> SalesEvidence:
        status, raw = self._execute({"scope": {}, "currentPeriod": period.as_wire()})
        return build_sales_evidence(raw, status, period, tool_call_id)
