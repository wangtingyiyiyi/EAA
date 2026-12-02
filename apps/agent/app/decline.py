from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, localcontext
import re
from typing import Any

from .contracts import ContractError, SalesEvidence, ToolCall, strict_json_loads
from .tools import BREAKDOWN_TOOL_NAME, RANKING_GATEWAY_TOOL, _COUNT, _UUID, _object, _rate, _rounded, parse_timestamp


@dataclass(frozen=True)
class DeclineBreakdown:
    analysis_id: str
    dimension: str
    contributors: tuple[dict[str, str], ...]

    def as_wire(self) -> dict[str, Any]:
        return {"analysisId": self.analysis_id, "dimension": self.dimension, "contributors": list(self.contributors)}


def decline_branch(evidence: SalesEvidence) -> str:
    if not evidence.east_china_region_id or evidence.comparison is None:
        raise ContractError("Expected a trusted East China quarter comparison")
    change = Decimal(evidence.comparison.sales_amount_delta)
    if change < 0:
        return "declined"
    if change > 0:
        return "increased"
    if evidence.order_count == evidence.comparison.baseline_order_count == "0":
        return "no_orders"
    return "unchanged"


def quarter_projection(evidence: SalesEvidence, breakdown: DeclineBreakdown | None) -> dict[str, Any]:
    comparison = evidence.comparison
    branch = decline_branch(evidence)
    return {
        "region": "华东", "branch": branch,
        "analysisId": evidence.analysis_id,
        "baselineOrderCount": comparison.baseline_order_count,
        "comparison": comparison.as_wire(),
        "breakdown": breakdown.as_wire() if breakdown else None,
    }


def quarter_model_summary(evidence: SalesEvidence, breakdown: DeclineBreakdown | None = None) -> dict[str, Any]:
    return {
        "analysisId": evidence.analysis_id, "branch": decline_branch(evidence),
        "dimension": evidence.decline_dimension,
        "breakdownAnalysisId": breakdown.analysis_id if breakdown else None,
    }


def select_breakdown(calls: tuple[ToolCall, ...], evidence: SalesEvidence, first_call: ToolCall) -> ToolCall:
    if not evidence.decline_dimension or len(calls) != 1:
        raise ContractError("A confirmed decline requires one breakdown call")
    call = calls[0]
    if (call.name != BREAKDOWN_TOOL_NAME or not call.id.strip() or call.id == first_call.id
            or strict_json_loads(call.arguments) != {"dimension": evidence.decline_dimension}):
        raise ContractError("Breakdown request differs from the trusted decision")
    return call


def _cents(value: Any, *, signed: bool = False) -> int:
    if not isinstance(value, str) or len(value) > 80:
        raise ContractError("Invalid breakdown amount")
    if value.startswith("-"):
        if not signed or value == "-0.00":
            raise ContractError("Invalid negative breakdown amount")
        return -_cents(value[1:])
    if not re.fullmatch(r"(0|[1-9][0-9]*)\.[0-9]{2}", value):
        raise ContractError("Invalid breakdown amount")
    return int(value.replace(".", ""))


def build_breakdown(value: Any, evidence: SalesEvidence, dimension: str) -> DeclineBreakdown:
    root = _object(value, {"status", "tool", "context", "totals", "rows", "remainder", "reconciliation", "truncated", "warnings"}, "breakdown")
    if root["status"] != "ok" or root["tool"] != RANKING_GATEWAY_TOOL or dimension != evidence.decline_dimension:
        raise ContractError("Unexpected breakdown tool")
    expected_context = {
        "analysisAsOf": evidence.analysis_as_of, "datasetVersion": evidence.dataset_version,
        "metricDefinitionVersion": evidence.metric_definition_version, "calculationVersion": evidence.calculation_version,
        "timezone": evidence.timezone, "currency": evidence.currency, "metric": evidence.metric,
        "scope": {"regionId": evidence.east_china_region_id}, "comparisonMode": "double",
        "comparisonBasis": evidence.comparison.basis, "baselineTruncated": False,
        "coverageStatus": evidence.coverage_status, "dimension": dimension, "sortBy": "change_asc", "limit": 5,
    }
    context = _object(root["context"], set(expected_context) | {"analysisId", "currentPeriod", "baselinePeriod"}, "breakdown context")
    analysis_id = context["analysisId"]
    if (not isinstance(analysis_id, str) or not _UUID.fullmatch(analysis_id) or analysis_id == evidence.analysis_id
            or any(type(context[key]) is not type(expected) or context[key] != expected for key, expected in expected_context.items())):
        raise ContractError("Breakdown context differs from comparison")
    for field, expected in (("currentPeriod", evidence.current_period), ("baselinePeriod", evidence.comparison.baseline_period)):
        period = _object(context[field], {"start", "endExclusive"}, field)
        if any(parse_timestamp(period[key]) != parse_timestamp(stamp) for key, stamp in expected.as_wire().items()):
            raise ContractError("Breakdown period differs from comparison")
    totals = {"currentAmount": evidence.sales_amount, "baselineAmount": evidence.comparison.baseline_sales_amount,
              "netChangeAmount": evidence.comparison.sales_amount_delta}
    reconciliation = _object(root["reconciliation"], {"currentMatched", "baselineMatched", "changeMatched"}, "reconciliation")
    if root["totals"] != totals or not all(flag is True for flag in reconciliation.values()):
        raise ContractError("Breakdown totals do not reconcile")
    if (not isinstance(root["rows"], list) or not 1 <= len(root["rows"]) <= 5
            or not isinstance(root["warnings"], list) or any(not isinstance(item, str) for item in root["warnings"])):
        raise ContractError("Invalid breakdown rows or warnings")
    contributors = []
    seen: set[str] = set()
    previous: tuple[int, int] | None = None
    current_sum = baseline_sum = 0
    net = _cents(totals["netChangeAmount"], signed=True)
    for value in root["rows"]:
        row = _object(value, {"entityId", "entityCode", "entityName", "currentAmount", "baselineAmount",
                              "changeAmount", "changeRatePercent", "contributionToNetChangePercent", "rank"}, "breakdown row")
        entity_id, name = row["entityId"], row["entityName"]
        if (not isinstance(entity_id, str) or not 1 <= len(entity_id) <= 19 or not _COUNT.fullmatch(entity_id)
                or not 0 < int(entity_id) <= 2**63 - 1 or entity_id in seen or not isinstance(name, str)
                or not 1 <= len(name) <= 160 or name != name.strip() or any(not char.isprintable() for char in name)
                or row["rank"] is not None or (row["entityCode"] is not None and
                    (not isinstance(row["entityCode"], str) or len(row["entityCode"]) > 50 or not row["entityCode"].isprintable()))):
            raise ContractError("Invalid breakdown entity")
        current, baseline = _cents(row["currentAmount"]), _cents(row["baselineAmount"])
        delta = _cents(row["changeAmount"], signed=True)
        order = (delta, int(entity_id))
        if current - baseline != delta or (previous is not None and order <= previous):
            raise ContractError("Breakdown row does not reconcile or is out of order")
        with localcontext() as arithmetic:
            arithmetic.prec = 80
            if (row["changeRatePercent"] != _rate(Decimal(current), Decimal(baseline))
                    or row["contributionToNetChangePercent"] != _rounded(Decimal(delta) * 100 / net)):
                raise ContractError("Breakdown row rates do not reconcile")
        previous = order
        seen.add(entity_id)
        current_sum += current
        baseline_sum += baseline
        if delta < 0:
            contributors.append({key: row[key] for key in ("entityId", "entityName", "currentAmount", "baselineAmount", "changeAmount")})
    remainder = _object(root["remainder"], {"entityCount", "currentAmount", "baselineAmount", "changeAmount"}, "remainder")
    count = remainder["entityCount"]
    if not isinstance(count, str) or not _COUNT.fullmatch(count) or root["truncated"] is not (count != "0"):
        raise ContractError("Invalid breakdown remainder count")
    current, baseline = _cents(remainder["currentAmount"]), _cents(remainder["baselineAmount"])
    if ((count == "0" and (current or baseline)) or (count != "0" and len(root["rows"]) != 5)
            or current - baseline != _cents(remainder["changeAmount"], signed=True)
            or current + current_sum != _cents(totals["currentAmount"])
            or baseline + baseline_sum != _cents(totals["baselineAmount"]) or not contributors):
        raise ContractError("Breakdown remainder does not reconcile")
    return DeclineBreakdown(analysis_id, dimension, tuple(contributors))


def render_quarter_answer(evidence: SalesEvidence, breakdown: DeclineBreakdown | None) -> str:
    comparison = evidence.comparison
    branch = decline_branch(evidence)
    if branch == "no_orders":
        return "华东本季度截至演示数据基准与上季度同期均无已支付订单，无法分析销售下降。"
    current, baseline, delta = map(Decimal, (evidence.sales_amount, comparison.baseline_sales_amount, comparison.sales_amount_delta))
    rate = f"（{Decimal(comparison.sales_rate_percent):+.2f}%）" if comparison.sales_rate_percent is not None else "（上季度同期销售额为零，变化率不适用）"
    result = f"华东本季度截至演示数据基准的已支付销售额为 ¥{current:,.2f}，上季度同期为 ¥{baseline:,.2f}，"
    if branch == "unchanged":
        return result + "两期持平，无需拆解下降原因。"
    if branch == "increased":
        return result + f"增加 ¥{delta:,.2f}{rate}，下降前提不成立。"
    if breakdown is None:
        raise ContractError("Missing breakdown for a confirmed decline")
    dimension = "商品" if breakdown.dimension == "product" else "客户"
    followup = "销量及成交单价" if breakdown.dimension == "product" else "订单量及单笔金额"
    return result + f"减少 ¥{-delta:,.2f}{rate}。已按{dimension}列出主要负向金额贡献，可优先核查这些{dimension}的{followup}。实际原因仍需业务核实。"
