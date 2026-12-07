from __future__ import annotations

import uuid

from .budget import BudgetLedger, V1_WEB_ALLOCATIONS, WEB_ACCEPTANCE_POLICIES, WEB_V1_DAILY_ALLOCATION
from .config import TrustedConfig
from .live_execution import LiveExecution
from .observability import TraceError, TraceWriter
from .supervisor import DECLINE_PHASES, RUN_PHASES, Supervisor


def run_controlled(command: str, question: str, config: TrustedConfig, ledger: BudgetLedger, *,
                   worker_entry: str = "app.runtime:production_worker",
                   web_entrypoint: bool = False, execution: LiveExecution | None = None) -> tuple[dict, int]:
    if config.allocation_id in {*WEB_ACCEPTANCE_POLICIES, *V1_WEB_ALLOCATIONS} and not web_entrypoint:
        return {"status": "failed", "error": {"category": "control", "code": "PHASE_DENIED",
                "safe_message": "该额度仅供 Web 验收。"}}, 4
    run_id = execution.run_id if execution is not None else f"run_{uuid.uuid4().hex}"
    try:
        trace = TraceWriter(config.trace_dir, run_id)
    except TraceError:
        return {"status": "failed", "run_id": run_id, "error": {"category": "trace",
                "code": "TRACE_FAILED", "safe_message": "证据记录不可用，本次查询未执行。"}}, 1
    decline_enabled = web_entrypoint and config.allocation_id == WEB_V1_DAILY_ALLOCATION and config.enable_decline_analysis
    phase_order = (("model",) if command in {"hello-llm", "hello-tool-calling"}
                   else DECLINE_PHASES if decline_enabled else RUN_PHASES)
    payload = {"command": command, "question": question, "phases": list(phase_order),
               "answerValidation": command == "run", "entrypoint": "web" if web_entrypoint else "cli"}
    if execution is not None and execution.follow_up_source_run_id is not None:
        payload["require_previous_month_sales"] = True
    try:
        try:
            outcome = Supervisor(run_timeout=config.run_timeout_seconds).execute_controlled(
                worker_entry, payload, ledger=ledger, trace=trace,
                allocation_id=config.allocation_id, run_id=run_id, execution=execution)
        except (TraceError, OSError):
            return {"status": "failed", "run_id": run_id, "error": {"category": "control",
                    "code": "CONTROL_FAILED", "safe_message": "受控执行失败，本次查询未完成。"}}, 1
    finally:
        trace.close()
    if outcome.result is not None and outcome.error_code is None:
        value = outcome.result
        status = value.get("status") if isinstance(value, dict) else None
        if status == "completed":
            return value, 0
    code = outcome.error_code or "INTERNAL_ERROR"
    if code == "CONTROL_FAILED" and execution is not None and execution.stopping.is_set():
        code = "ANALYSIS_STOP_UNCONFIRMED"
    safe = {
        "DEADLINE_EXCEEDED": "执行超时，本次查询未完成。",
        "ANALYSIS_CANCELLED": "分析已停止。",
        "ANALYSIS_STOP_UNCONFIRMED": "无法确认分析已安全停止。",
        "BUDGET_EXHAUSTED": "预算不足，本次查询未执行。",
        "CONTROL_FAILED": "受控执行失败，本次查询未完成。",
    }.get(code, "执行失败，本次没有可信结果。")
    exit_code = 5 if code == "DEADLINE_EXCEEDED" else 4 if code == "BUDGET_EXHAUSTED" else 1
    return {"status": "failed", "run_id": run_id, "error": {"category": "control", "code": code,
            "safe_message": safe}}, exit_code
