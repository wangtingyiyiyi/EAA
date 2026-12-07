from __future__ import annotations

from decimal import Decimal
from typing import Any

from .contracts import ContractError, RegionRankingEvidence, strict_json_loads
from .tools import MonthIntent, RANKING_GATEWAY_TOOL, _UUID, _money, _object, expected_month_window, parse_timestamp


def build_ranking_evidence(value: Any) -> RegionRankingEvidence:
    result = _object(value, {"status", "tool", "context", "salesAmount", "regions",
                             "truncated", "remainingRegionCount"}, "ranking")
    if (result["status"] != "ok" or result["tool"] != RANKING_GATEWAY_TOOL
            or result["truncated"] is not False or result["remainingRegionCount"] != "0"):
        raise ContractError("Ranking is incomplete")
    context = _object(result["context"], {"analysisId", "analysisAsOf", "datasetVersion", "metricDefinitionVersion",
                                         "calculationVersion", "timezone", "currency", "metric",
                                         "currentPeriod", "coverageStatus"}, "ranking context")
    if (not isinstance(context["analysisId"], str) or not _UUID.fullmatch(context["analysisId"])
            or context["timezone"] != "Asia/Shanghai" or context["currency"] != "CNY"
            or context["metric"] != "paid_sales_amount" or context["coverageStatus"] != "complete"):
        raise ContractError("Invalid ranking context")
    for version in ("datasetVersion", "metricDefinitionVersion", "calculationVersion"):
        if not isinstance(context[version], str) or not context[version].strip() or len(context[version]) > 80:
            raise ContractError("Invalid ranking version evidence")
    period = _object(context["currentPeriod"], {"start", "endExclusive"}, "ranking period")
    start, end = parse_timestamp(period["start"]), parse_timestamp(period["endExclusive"])
    reference = parse_timestamp(context["analysisAsOf"])
    if start >= end or (start, end) != expected_month_window(MonthIntent("current_month"), reference):
        raise ContractError("Invalid ranking period")

    total = _money(result["salesAmount"], "ranking total")
    if not isinstance(result["regions"], list) or len(result["regions"]) > 200:
        raise ContractError("Invalid ranking rows")
    regions = []
    previous = None
    ids: set[int] = set()
    total_cents = 0
    rank = 0
    for value in result["regions"]:
        row = _object(value, {"regionId", "regionName", "salesAmount"}, "region")
        region_id, name = row["regionId"], row["regionName"]
        if (not isinstance(region_id, str) or not region_id.isascii() or not region_id.isdecimal()
                or region_id.startswith("0") or len(region_id) > 19 or int(region_id) > 2**63 - 1
                or not isinstance(name, str) or name != name.strip() or not name or len(name) > 80
                or any(ord(char) < 32 or ord(char) == 127 for char in name)):
            raise ContractError("Invalid region identity")
        amount = _money(row["salesAmount"], "region amount")
        cents = int(amount.replace(".", ""))
        key = (cents, int(region_id))
        if key[1] in ids or (previous is not None and key <= previous):
            raise ContractError("Duplicate or unsorted region")
        ids.add(key[1])
        total_cents += cents
        if previous is None or cents != previous[0]:
            rank += 1
        regions.append({**row, "rank": str(rank)})
        previous = key
    if total_cents != int(total.replace(".", "")):
        raise ContractError("Ranking does not reconcile")
    return RegionRankingEvidence(context["analysisId"], context, total, tuple(regions))


def ranking_summary(analysis_id: str, regions: tuple[dict[str, str], ...] | list[dict[str, str]]) -> dict[str, Any]:
    lowest = [row for row in regions if row["rank"] == "1"]
    return {
        "analysisId": analysis_id,
        "lowestSalesAmount": lowest[0]["salesAmount"] if lowest else None,
        "lowestRegionCount": str(len(lowest)),
    }


def validate_ranking_answer(raw: str, evidence: RegionRankingEvidence) -> dict[str, Any]:
    value = strict_json_loads(raw)
    expected = ranking_summary(evidence.analysis_id, evidence.regions)
    if value != expected:
        raise ContractError("Final ranking differs from evidence")
    return expected


def render_ranking_answer(evidence: RegionRankingEvidence) -> str:
    lowest = [row for row in evidence.regions if row["rank"] == "1"]
    if not lowest:
        return "本月没有可排名的区域。"
    amount = Decimal(lowest[0]["salesAmount"])
    if len(lowest) > 1 and len(lowest) == len(evidence.regions):
        return f"本月全部 {len(lowest)} 个区域并列最低，已支付销售额均为 ¥{amount:,.2f}。"
    names = "、".join(row["regionName"] for row in lowest)
    if len(names) > 380:
        names = f"共 {len(lowest)} 个区域（详见排名表）"
    tied = "并列" if len(lowest) > 1 else ""
    return f"本月{names}的已支付销售额{tied}最低，为 ¥{amount:,.2f}。"
