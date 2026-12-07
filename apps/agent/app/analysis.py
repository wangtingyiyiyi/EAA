from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from .budget import (
    BudgetError, BudgetLedger, CLAIM_FIELDS, WEB_ACCEPTANCE_POLICIES, WEB_ACCEPTANCE_QUESTIONS,
    V1_WEB_ALLOCATIONS,
)
from .config import ConfigError, TrustedConfig, load_config
from .contracts import ContractError, strict_json_loads
from .execution import run_controlled
from .live_execution import LiveExecution
from .ranking import ranking_summary
from .tools import parse_timestamp

MAX_QUESTION_LENGTH = 1000
MAX_TRACE_BYTES = 256 * 1024
_RUN_ID = re.compile(r"run_[0-9a-f]{32}")
_STEPS = {"model.request.completed": "model", "tool.execution.completed": "tool"}
_ERRORS = {
    "ANALYSIS_DISABLED": (503, "问答入口尚未启用。"),
    "FORBIDDEN": (403, "当前请求无权执行问答。"),
    "WEB_CASE_NOT_AUTHORIZED": (403, "请提交本次获批的固定验收问题。"),
    "INVALID_QUESTION": (400, "请输入 1 到 1000 字符的问题。"),
    "ANALYSIS_BUSY": (409, "已有分析正在执行，请等待完成。"),
    "ANALYSIS_CANCELLED": (409, "分析已停止。"),
    "TURN_NOT_FOUND": (404, "未找到要停止的分析。"),
    "CONVERSATION_NOT_FOUND": (404, "未找到该对话。"),
    "CONVERSATION_READ_ONLY": (409, "该对话已归档，请返回当前对话。"),
    "ANALYSIS_STOP_UNCONFIRMED": (503, "无法确认分析已安全停止，请检查服务状态。"),
    "REQUEST_ID_CONFLICT": (409, "该请求已关联到另一道问题。"),
    "ANALYSIS_INTERRUPTED": (503, "上次分析因服务重启中断，请查看已有结果。"),
    "CONVERSATION_UNAVAILABLE": (503, "暂时无法读取或保存当前会话。"),
    "BUDGET_EXHAUSTED": (429, "可用分析额度不足。"),
    "RECONCILIATION_FAILED": (503, "销售数据暂无法核对，请稍后查询。"),
    "CONFIG_INVALID": (503, "问答服务暂不可用。"),
    "BUDGET_LEDGER_INVALID": (503, "分析额度暂不可用。"),
    "DATA_SOURCE_UNAVAILABLE": (503, "销售数据暂不可用。"),
    "CLARIFY_MONTH": (422, "你想查本月、上月，还是某个明确的年月？"),
    "CLARIFY_FOLLOW_UP": (422, "请明确要查询的月份和指标，例如「上月销售额是多少？」。"),
    "UNSUPPORTED_QUERY": (422, "当前支持全公司单月销售额和订单数查询。"),
    "COVERAGE_INSUFFICIENT": (422, "数据未覆盖所选月份。可指定有覆盖的月份，或查询截至演示基准的本月。"),
    "COVERAGE_UNKNOWN": (503, "当前无法确认该期间的数据覆盖范围。"),
    "CURRENT_PERIOD_OUT_OF_COVERAGE": (422, "当前数据未完整覆盖该期间。"),
    "INCOMPARABLE_PERIODS": (422, "本季度与上季度的窗口不完全可比，无法分析下降贡献。"),
    "TOOL_ARGUMENTS_INVALID": (422, "请明确要查询的自然月，例如 2026 年 10 月。"),
    "DEADLINE_EXCEEDED": (504, "分析超时，未返回可信结果。"),
    "QUERY_TIMEOUT": (504, "销售查询超时。"),
    "EVIDENCE_INCOMPLETE": (502, "分析证据不完整，无法展示结果。"),
    "ANALYSIS_FAILED": (502, "本次分析未返回可信结果。"),
}


def analysis_error(code: str, run_id: str | None = None) -> tuple[int, dict[str, Any]]:
    code = code if code in _ERRORS else "ANALYSIS_FAILED"
    status, message = _ERRORS[code]
    return status, {"status": "error", "runId": run_id, "error": {"code": code, "message": message}}


def _read_run_trace(trace_dir: Path, run_id: str) -> list[dict]:
    if not _RUN_ID.fullmatch(run_id):
        raise ValueError("Invalid Run identifier")
    with (trace_dir / f"{run_id}.jsonl").open("rb") as trace:
        raw = trace.read(MAX_TRACE_BYTES + 1)
    if len(raw) > MAX_TRACE_BYTES or not raw.endswith(b"\n"):
        raise ValueError("Incomplete trace")
    records = [strict_json_loads(line) for line in raw.decode("utf-8").splitlines()]
    if any(record["runId"] != run_id or record["sequence"] != index
           for index, record in enumerate(records, 1)):
        raise ValueError("Mismatched trace")
    return records


def _project_result(result: dict, trace_dir: Path) -> dict:
    run_id = result["run_id"]
    records = _read_run_trace(trace_dir, run_id)
    if records[-1]["event"] != "run.completed":
        raise ValueError("Missing successful completion")
    evidence_event, *followup = [event["data"] for event in records if event["event"] == "evidence.accepted"]
    answer_event, = [event["data"] for event in records if event["event"] == "answer.validation.completed"]
    config_event, = [event["data"] for event in records if event["event"] == "config.validated"]
    if evidence_event["analysisId"] != result["analysis_id"] or answer_event["answer"] != result["answer"]:
        raise ValueError("Mismatched analysis")
    evidence = evidence_event["evidence"]
    context = evidence["context"]
    current = evidence["current"]
    expected_steps = ["model", "tool", "model"]
    if "quarter" in evidence:
        quarter = evidence["quarter"]
        branch = quarter["branch"]
        if branch == "declined":
            breakdown, = followup
            quarter = {**quarter, "breakdown": breakdown["evidence"]}
            expected_steps += ["tool", "model"]
        elif followup:
            raise ValueError("A non-declining quarter cannot have breakdown evidence")
        breakdown = quarter["breakdown"]
        final = {"analysisId": evidence_event["analysisId"], "branch": branch,
                 "dimension": breakdown["dimension"] if breakdown else None,
                 "breakdownAnalysisId": breakdown["analysisId"] if breakdown else None}
        selected, = [event["data"] for event in records if event["event"] == "analysis.branch.selected"]
        if (answer_event["finalQuarterAnalysis"] != final or quarter["analysisId"] != final["analysisId"]
                or selected["analysisId"] != final["analysisId"] or selected["branch"] != branch
                or selected["dimension"] != final["dimension"]
                or (breakdown and followup[0]["analysisId"] != final["breakdownAnalysisId"])):
            raise ValueError("Mismatched quarter evidence")
        details = {"orderCount": current["orderCount"], "quarter": quarter}
    elif followup:
        raise ValueError("Unexpected follow-up evidence")
    elif "ranking" in evidence:
        if answer_event["finalRegionRanking"] != ranking_summary(evidence_event["analysisId"], evidence["ranking"]["regions"]):
            raise ValueError("Mismatched final ranking evidence")
        details = {"ranking": evidence["ranking"]}
    else:
        final = answer_event["finalSalesAnswer"]
        if (final["metric"] != context["metric"] or final["currency"] != context["currency"]
                or final["salesAmount"] != current["salesAmount"] or final["orderCount"] != current["orderCount"]
                or any(parse_timestamp(final["currentPeriod"][field]) != parse_timestamp(context["currentPeriod"][field])
                       for field in ("start", "endExclusive"))):
            raise ValueError("Mismatched final result evidence")
        details = {"orderCount": current["orderCount"],
                   **({"comparison": evidence["comparison"]} if "comparison" in evidence else {})}
    steps = [
        {"sequence": event["sequence"], "kind": _STEPS[event["event"]], "latencyMs": event["data"]["latencyMs"]}
        for event in records if event["event"] in _STEPS and event["data"].get("outcome") == "succeeded"
    ]
    if [step["kind"] for step in steps] != expected_steps:
        raise ValueError("Missing execution steps")
    return {
        "status": "completed",
        "runId": run_id,
        "answer": result["answer"],
        "mode": config_event["executionMode"],
        "result": {
            "analysisId": evidence_event["analysisId"],
            "currency": context["currency"],
            "timezone": context["timezone"],
            "analysisAsOf": context["analysisAsOf"],
            "period": {field: context["currentPeriod"][field] for field in ("start", "endExclusive")},
            "salesAmount": current["salesAmount"],
            **details,
        },
        "steps": steps,
    }


def run_analysis(question: str, config: TrustedConfig, *, worker_entry: str = "app.runtime:production_worker",
                 execution: LiveExecution | None = None) -> tuple[int, dict]:
    ledger = BudgetLedger(config.ledger_path, config.lock_path, config.authorization_id)
    try:
        if config.allocation_id in WEB_ACCEPTANCE_POLICIES:
            claim_field = CLAIM_FIELDS[config.allocation_id]
            if ledger.read().get(claim_field):
                return analysis_error("BUDGET_EXHAUSTED")
        available = ledger.summary(config.allocation_id)["available"]
    except BudgetError:
        return analysis_error("BUDGET_LEDGER_INVALID")
    if available["model"] < 2 or available["tool"] < 1:
        return analysis_error("BUDGET_EXHAUSTED")
    try:
        value, exit_code = run_controlled(
            "run", question, config, ledger, worker_entry=worker_entry, web_entrypoint=True, execution=execution
        )
    except (OSError, RuntimeError):
        return analysis_error("ANALYSIS_FAILED")
    if exit_code != 0:
        return analysis_error(value["error"]["code"], value.get("run_id"))
    try:
        return 200, _project_result(value, config.trace_dir)
    except (ContractError, OSError, KeyError, IndexError, TypeError, ValueError):
        return analysis_error("EVIDENCE_INCOMPLETE", value.get("run_id"))


def run_configured_analysis(question: str, env: dict[str, str],
                            execution: LiveExecution | None = None) -> tuple[int, dict]:
    try:
        config = load_config(env)
    except (ConfigError, ValueError):
        return analysis_error("CONFIG_INVALID")
    if config.allocation_id in V1_WEB_ALLOCATIONS:
        return run_analysis(question, config, execution=execution)
    if config.allocation_id not in WEB_ACCEPTANCE_POLICIES:
        return analysis_error("ANALYSIS_DISABLED")
    if question != WEB_ACCEPTANCE_QUESTIONS[config.allocation_id]:
        return analysis_error("WEB_CASE_NOT_AUTHORIZED")
    return run_analysis(question, config)
