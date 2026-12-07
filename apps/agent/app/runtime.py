from __future__ import annotations

import json
import os
import re
import time
import uuid
from decimal import Decimal
from typing import Any, Callable, Protocol

from .contracts import (
    AgentState, ContractError, FinalSalesAnswer, ModelReply, Period, RegionRankingEvidence, ToolCall,
    RunError, RunPhase, RunResult, RunStatus, SalesComparison, SalesEvidence,
    strict_json_loads,
)
from .budget import V1_WEB_ALLOCATIONS, WEB_S01_B_ALLOCATION, WEB_V1_DAILY_ALLOCATION
from .decline import (DeclineBreakdown, decline_branch, quarter_model_summary, quarter_projection,
                      render_quarter_answer, select_breakdown)
from .llm_client import MONTH_CONTROL_REPLIES
from .prompts import MONTH_SYSTEM_PROMPT, S05_PROMPT, SYSTEM_PROMPT, V1_S03_SYSTEM_PROMPT, V1_SYSTEM_PROMPT
from .ranking import ranking_summary, render_ranking_answer, validate_ranking_answer
from .tools import (BREAKDOWN_ROUTE, BREAKDOWN_TOOL_NAME, QUARTER_ROUTE, QUARTER_TOOL_NAME, RANKING_ROUTE,
                    RANKING_TOOL_NAME, TOOL_NAME, BreakdownIntent, MonthIntent, QuarterIntent, SalesSelection,
                    evidence_projection, sales_request, validate_tool_batch)


class Model(Protocol):
    def first_round(self, messages: list[dict[str, Any]]): ...
    def second_round(self, messages: list[dict[str, Any]]): ...
    def choose_breakdown(self, messages: list[dict[str, Any]]): ...


class Adapter(Protocol):
    def execute(self, period: SalesSelection,
                tool_call_id: str) -> SalesEvidence | RegionRankingEvidence | DeclineBreakdown: ...


class Admission(Protocol):
    def request(self, phase: str, attempt_id: str) -> float: ...
    def complete(self, phase: str, attempt_id: str, outcome: str = "succeeded") -> None: ...


_MONEY = re.compile(r"^(0|[1-9][0-9]*)\.[0-9]{2}$")
_COUNT = re.compile(r"^(0|[1-9][0-9]*)$")
_MODEL_ID = re.compile(r"^deepseek-[a-z0-9][a-z0-9._:-]{0,63}$")


def _safe_model_id(value: Any) -> str | None:
    """Keep only bounded provider model identifiers in persisted evidence."""
    return value if isinstance(value, str) and _MODEL_ID.fullmatch(value) else None


def _safe_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Retain protocol shape while excluding arbitrary user text from Trace."""
    safe: list[dict[str, Any]] = []
    for message in messages:
        role = message.get("role")
        if role == "system":
            safe.append({"role": "system", "content": "SYSTEM_PROMPT"})
        elif role == "user":
            safe.append({"role": "user", "content": "<redacted-user-question>"})
        else:
            safe.append({key: value for key, value in message.items() if key in {"role", "content", "tool_calls", "tool_call_id"}})
    return safe


def validate_final_answer(raw: str, evidence: SalesEvidence) -> FinalSalesAnswer:
    value = strict_json_loads(raw)
    if not isinstance(value, dict) or set(value) != {"metric", "currency", "currentPeriod", "salesAmount", "orderCount"}:
        raise ContractError("Final answer must contain exactly five fields")
    period = value["currentPeriod"]
    if not isinstance(period, dict) or set(period) != {"start", "endExclusive"}:
        raise ContractError("Final answer period is invalid")
    from .tools import parse_timestamp
    if parse_timestamp(period["start"]) != parse_timestamp(evidence.current_period.start) or parse_timestamp(period["endExclusive"]) != parse_timestamp(evidence.current_period.end_exclusive):
        raise ContractError("Final answer period differs from evidence")
    if value["metric"] != evidence.metric or value["currency"] != evidence.currency:
        raise ContractError("Final answer metric differs from evidence")
    if not isinstance(value["salesAmount"], str) or not _MONEY.fullmatch(value["salesAmount"]):
        raise ContractError("Final salesAmount is invalid")
    if not isinstance(value["orderCount"], str) or not _COUNT.fullmatch(value["orderCount"]):
        raise ContractError("Final orderCount is invalid")
    if Decimal(value["salesAmount"]) != Decimal(evidence.sales_amount) or value["orderCount"] != evidence.order_count:
        raise ContractError("Final answer differs from evidence")
    return FinalSalesAnswer(value["metric"], value["currency"], Period(period["start"], period["endExclusive"]), value["salesAmount"], value["orderCount"])


def render_answer(answer: FinalSalesAnswer, *, current_month: bool = False,
                  comparison: SalesComparison | None = None) -> str:
    from .tools import parse_timestamp
    from zoneinfo import ZoneInfo
    start = parse_timestamp(answer.current_period.start).astimezone(ZoneInfo("Asia/Shanghai"))
    amount = Decimal(answer.sales_amount)
    if comparison:
        baseline = Decimal(comparison.baseline_sales_amount)
        change = Decimal(comparison.sales_amount_delta)
        direction = "持平" if change.is_zero() else f"{'增加' if change > 0 else '减少'} ¥{abs(change):,.2f}"
        rate = (f"{Decimal(comparison.sales_rate_percent):+.2f}%"
                if comparison.sales_rate_percent is not None else "上月同期销售额为零，变化率不适用")
        return f"本期已支付销售额为 ¥{amount:,.2f}，上月同期为 ¥{baseline:,.2f}，环比{direction}（{rate}）。"
    label = f"{start.year} 年 {start.month} 月"
    if current_month:
        end = parse_timestamp(answer.current_period.end_exclusive).astimezone(ZoneInfo("Asia/Shanghai"))
        label += f"截至 {end.month} 月 {end.day} 日 {end:%H:%M}，"
    return f"{label}已支付销售额为 ¥{amount:,.2f}，订单数为 {answer.order_count} 笔。"


class NativeRuntime:
    def __init__(self, *, model: Model, adapter: Adapter, clock=time.monotonic, run_timeout: float = 60.0,
                 admission: Admission | None = None, emit: Callable[[str, str, dict[str, Any]], None] | None = None,
                 relative_months: bool = False, allow_comparison: bool = False, allow_ranking: bool = False,
                 allow_decline: bool = False):
        self.model, self.adapter, self.clock, self.run_timeout, self.admission, self.emit = model, adapter, clock, run_timeout, admission, emit
        self.relative_months = relative_months or allow_comparison
        self.allow_comparison = allow_comparison
        self.allow_ranking = allow_ranking
        self.allow_decline = allow_decline
        self.raw_final_content: str | None = None
        self.last_evidence: SalesEvidence | RegionRankingEvidence | None = None

    def run(self, question: str, run_id: str | None = None, *, require_previous_month_sales: bool = False) -> RunResult:
        started = self.clock()
        self.raw_final_content = None
        self.last_evidence = None
        state = AgentState(run_id or str(uuid.uuid4()), question, deadline=started + self.run_timeout)
        prompt = (V1_S03_SYSTEM_PROMPT if self.allow_ranking else V1_SYSTEM_PROMPT if self.allow_comparison
                  else MONTH_SYSTEM_PROMPT if self.relative_months else SYSTEM_PROMPT)
        if self.allow_decline:
            prompt = S05_PROMPT + prompt
        state.messages = [{"role": "system", "content": prompt}, {"role": "user", "content": question}]
        try:
            state.status = RunStatus.RUNNING
            first = self._ask(state, self.model.first_round)
            if (self.relative_months and first.finish_reason == "stop"
                    and not first.tool_calls and first.content in MONTH_CONTROL_REPLIES):
                state.status, state.phase = RunStatus.FAILED, RunPhase.FINISHED
                state.error = RunError("input", first.content, "请确认要查询的月份和业务范围。")
                return self._result(state, started)
            call, period = validate_tool_batch(first.tool_calls, relative_months=self.relative_months,
                                               allow_comparison=self.allow_comparison, allow_ranking=self.allow_ranking,
                                               allow_decline=self.allow_decline)
            if require_previous_month_sales and (call.name != TOOL_NAME or period != MonthIntent("previous_month")):
                raise ContractError("Follow-up requires single-period previous-month sales")
            evidence = self._execute_tool(state, first, call, period)
            if isinstance(evidence, DeclineBreakdown):
                raise ContractError("Breakdown cannot be the first evidence")
            state.evidence = self.last_evidence = evidence
            breakdown = None
            if isinstance(period, QuarterIntent):
                branch = decline_branch(evidence)
                if self.emit:
                    self.emit("analysis.branch.selected", "tool", {
                        "branch": branch, "analysisId": evidence.analysis_id, "dimension": evidence.decline_dimension,
                        "nextTool": BREAKDOWN_TOOL_NAME if branch == "declined" else None,
                    })
                if branch == "declined":
                    choice = self._ask(state, self.model.choose_breakdown, followup=True)
                    followup = select_breakdown(choice.tool_calls, evidence, call)
                    breakdown = self._execute_tool(state, choice, followup, BreakdownIntent(evidence, evidence.decline_dimension))
                    if not isinstance(breakdown, DeclineBreakdown):
                        raise ContractError("Expected the selected breakdown evidence")
            final_reply = self._ask(state, self.model.second_round, final=True, tool=call.name)
            state.phase = RunPhase.VALIDATING
            if final_reply.tool_calls or final_reply.content is None:
                raise ContractError("Final model response may not call a tool")
            if isinstance(period, QuarterIntent):
                summary = quarter_model_summary(evidence, breakdown)
                if strict_json_loads(final_reply.content) != summary:
                    raise ContractError("Final quarter summary differs from evidence")
                final_fields = {"finalQuarterAnalysis": summary}
                checks = {"quarterComparison": True, "breakdown": breakdown is not None}
                state.final_answer = render_quarter_answer(evidence, breakdown)
            elif isinstance(evidence, RegionRankingEvidence):
                final_fields = {"finalRegionRanking": validate_ranking_answer(final_reply.content, evidence)}
                checks = {"ranking": True, "amount": True, "count": True}
                state.final_answer = render_ranking_answer(evidence)
            else:
                final = validate_final_answer(final_reply.content, evidence)
                final_fields = {"finalSalesAnswer": {"metric": final.metric, "currency": final.currency,
                                                     "currentPeriod": final.current_period.as_wire(),
                                                     "salesAmount": final.sales_amount, "orderCount": final.order_count}}
                checks = {"period": True, "amount": True, "count": True}
                state.final_answer = render_answer(
                    final, current_month=isinstance(period, MonthIntent) and period.kind == "current_month",
                    comparison=evidence.comparison,
                )
            self.raw_final_content = final_reply.content
            if self.emit:
                attempt_id = f"{state.run_id}:model:{state.model_attempts}"
                self.emit("model.response.validated", "model", {"attemptId": attempt_id,
                           "responseId": final_reply.response_id, "toolCalls": [], **final_fields,
                           "rawFinalContent": final_reply.content})
                self.emit("answer.validation.completed", "validating", {"attemptId": attempt_id,
                           **final_fields, "checks": checks, "answer": state.final_answer})
            self._deadline(state)
            state.status, state.phase = RunStatus.COMPLETED, RunPhase.FINISHED
            return self._result(state, started)
        except TimeoutError:
            state.status, state.phase = RunStatus.TIMED_OUT, RunPhase.FINISHED
            state.error = RunError("deadline", "DEADLINE_EXCEEDED", "执行超时，本次查询未完成。")
        except ContractError:
            code = ("ANSWER_VALIDATION_FAILED" if state.phase is RunPhase.VALIDATING or state.model_attempts > state.tool_attempts + 1
                    else "TOOL_ARGUMENTS_INVALID")
            state.status, state.phase = RunStatus.FAILED, RunPhase.FINISHED
            state.error = RunError("protocol", code, "响应未通过安全契约校验，本次查询未完成。")
        except Exception as error:
            state.status, state.phase = RunStatus.FAILED, RunPhase.FINISHED
            code = getattr(error, "code", "INTERNAL_ERROR")
            state.error = RunError("execution", str(code), "查询执行失败，本次没有可信结果。")
        return self._result(state, started)

    def _ask(self, state: AgentState, complete, *, final: bool = False, followup: bool = False,
             tool: str | None = None) -> ModelReply:
        self._deadline(state)
        state.phase = RunPhase.MODEL
        state.model_attempts += 1
        round_number = state.model_attempts
        attempt_id = f"{state.run_id}:model:{round_number}"
        if self.admission:
            self.admission.request("model", attempt_id)
        if self.emit:
            tools = [TOOL_NAME]
            if self.allow_ranking:
                tools.append(RANKING_TOOL_NAME)
            if self.allow_decline:
                tools.append(QUARTER_TOOL_NAME)
            if followup:
                tools = [BREAKDOWN_TOOL_NAME]
            elif final and round_number == 3:
                tools.append(BREAKDOWN_TOOL_NAME)
            tool_trace = {"tools": tools} if self.allow_ranking or self.allow_decline else {"tool": TOOL_NAME}
            if tool:
                tool_trace["tool"] = tool
            self.emit("model.request.started", "model", {"attemptId": attempt_id, "round": round_number,
                       "toolChoice": "none" if final else "auto", "responseFormat": "json_object" if final else None,
                       **tool_trace, "messages": _safe_messages(state.messages)})
        started = self.clock()
        try:
            reply = complete(state.messages)
        except ContractError:
            if final:
                state.phase = RunPhase.VALIDATING
            if self.admission:
                self.admission.complete("model", attempt_id, "failed")
            raise
        except Exception:
            if self.admission:
                self.admission.complete("model", attempt_id, "failed")
            raise
        if self.emit:
            self.emit("model.request.completed", "model", {"attemptId": attempt_id,
                       "responseId": reply.response_id, "finishReason": reply.finish_reason, "outcome": "succeeded",
                       "latencyMs": max(0, int((self.clock() - started) * 1000)),
                       "usage": None if reply.usage is None else reply.usage.__dict__,
                       **({"model": model_id} if (model_id := _safe_model_id(reply.model)) else {})})
        if self.admission:
            self.admission.complete("model", attempt_id)
        return reply

    def _execute_tool(self, state: AgentState, reply: ModelReply, call: ToolCall,
                      period: SalesSelection) -> SalesEvidence | RegionRankingEvidence | DeclineBreakdown:
        request = sales_request(period)
        if self.emit:
            arguments = json.loads(call.arguments)
            self.emit("model.response.validated", "model", {"attemptId": f"{state.run_id}:model:{state.model_attempts}",
                       "responseId": reply.response_id, "toolCall": {"id": call.id, "name": call.name, "arguments": arguments}})
            self.emit("tool.call.proposed", "model", {"toolCallId": call.id, "toolName": call.name, "arguments": arguments})
            self.emit("tool.call.validated", "model", {"toolCallId": call.id, "toolName": call.name,
                       **{key: value for key, value in request.items() if key != "scope"}, "validation": "accepted"})
        self._deadline(state)
        state.phase = RunPhase.TOOL
        state.tool_attempts += 1
        if self.admission:
            self.admission.request("tool", call.id)
        if self.emit:
            self.emit("tool.execution.started", "tool", {"attemptId": call.id, "toolCallId": call.id,
                       "route": {RANKING_TOOL_NAME: RANKING_ROUTE, QUARTER_TOOL_NAME: QUARTER_ROUTE,
                                 BREAKDOWN_TOOL_NAME: BREAKDOWN_ROUTE}.get(call.name, "/internal/tools/get_sales_metrics"),
                       "request": request})
        started = self.clock()
        try:
            evidence = self.adapter.execute(period, call.id)
        except Exception as error:
            self._complete_tool(call, started, error)
            raise
        self._complete_tool(call, started)
        if isinstance(evidence, DeclineBreakdown):
            projection = evidence.as_wire()
            model_projection = quarter_model_summary(period.comparison, evidence)
        else:
            projection = evidence_projection(evidence)
            model_projection = projection
            if isinstance(evidence, RegionRankingEvidence):
                model_projection = ranking_summary(evidence.analysis_id, evidence.regions)
            elif isinstance(period, QuarterIntent):
                projection = {**projection, "quarter": quarter_projection(evidence, None)}
                model_projection = quarter_model_summary(evidence)
        if self.emit:
            self.emit("tool.response.validated", "tool", {"analysisId": evidence.analysis_id,
                       "response": getattr(self.adapter, "last_response", None) or projection, "errorType": None})
            self.emit("evidence.accepted", "tool", {"toolCallId": call.id, "analysisId": evidence.analysis_id,
                       "evidence": projection})
        assistant = {"role": "assistant", "content": reply.content, "tool_calls": [{
            "id": call.id, "type": "function", "function": {"name": call.name, "arguments": call.arguments}
        }]}
        tool_message = {"role": "tool", "tool_call_id": call.id,
                        "content": json.dumps(model_projection, ensure_ascii=False, separators=(",", ":"))}
        state.messages.extend([assistant, tool_message])
        if self.emit:
            self.emit("message.tool.appended", "tool", {"toolCallId": call.id, "projection": model_projection})
        return evidence

    def _complete_tool(self, call: ToolCall, started: float, error: Exception | None = None) -> None:
        outcome = "failed" if error else "succeeded"
        if self.emit:
            status = getattr(self.adapter, "last_http_status", None)
            self.emit("tool.execution.completed", "tool", {"attemptId": call.id, "outcome": outcome,
                       "latencyMs": max(0, int((self.clock() - started) * 1000)),
                       **({"code": getattr(error, "code", "TRANSPORT_ERROR")} if error else {}),
                       **({"httpStatus": status} if status is not None else {})})
        if self.admission:
            self.admission.complete("tool", call.id, outcome)

    def _deadline(self, state: AgentState) -> None:
        if self.clock() >= state.deadline:
            raise TimeoutError

    def _result(self, state: AgentState, started: float) -> RunResult:
        return RunResult(
            state.run_id, state.status, state.final_answer if state.status is RunStatus.COMPLETED else None,
            state.error, state.model_attempts, state.tool_attempts,
            max(0, int((self.clock() - started) * 1000)),
            state.evidence.analysis_id if state.evidence else None,
        )


def production_worker(connection, run_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Spawn entry used by the production CLI after trusted Ledger admission.

    The worker receives model/Gateway configuration through its role environment;
    it never receives database credentials, Ledger paths, or user-controlled routes.
    External clients are constructed lazily so Stage-A tests can replace them.
    """
    from .config import load_config
    from .gateway_client import GatewayClient
    from .llm_client import DeepSeekClient
    from .supervisor import WorkerAdmission

    config = load_config(os.environ)
    admission = WorkerAdmission(connection, run_id)
    command = payload.get("command", "run")
    question = payload.get("question", "")
    relative_months = config.allocation_id == WEB_S01_B_ALLOCATION and payload.get("entrypoint") == "web"
    allow_comparison = config.allocation_id in V1_WEB_ALLOCATIONS and payload.get("entrypoint") == "web"
    allow_ranking = allow_comparison and config.allocation_id == WEB_V1_DAILY_ALLOCATION and config.enable_region_ranking
    allow_decline = allow_comparison and config.allocation_id == WEB_V1_DAILY_ALLOCATION and config.enable_decline_analysis
    model = DeepSeekClient(api_key=config.api_key, base_url=config.api_base_url,
                           model=config.model, timeout=config.model_timeout_seconds,
                           relative_months=relative_months, allow_comparison=allow_comparison,
                           allow_ranking=allow_ranking, allow_decline=allow_decline)
    try:
        if command == "hello-llm":
            attempt_id = f"{run_id}:model:1"
            admission.request("model", attempt_id)
            try:
                reply = model.hello([{"role": "user", "content": "请用一句话解释什么是大语言模型。"}])
            except BaseException:
                admission.complete("model", attempt_id, "failed")
                raise
            admission.complete("model", attempt_id)
            return {"status": "completed", "answer": reply.content, "model_attempts": 1,
                    "tool_attempts": 0, "response_id": reply.response_id}
        if command == "hello-tool-calling":
            attempt_id = f"{run_id}:model:1"
            admission.request("model", attempt_id)
            try:
                reply = model.first_round([{"role": "system", "content": SYSTEM_PROMPT},
                                           {"role": "user", "content": question}])
                call, period = validate_tool_batch(reply.tool_calls)
            except BaseException:
                admission.complete("model", attempt_id, "failed")
                raise
            admission.complete("model", attempt_id)
            return {"status": "completed", "tool_name": call.name, "tool_call_id": call.id,
                    "arguments": call.arguments, "current_period": period.as_wire(),
                    "model_attempts": 1, "tool_attempts": 0, "response_id": reply.response_id}
        if command != "run":
            raise ContractError("Unknown production command")
        def emit(event: str, phase: str, data: dict[str, Any]) -> None:
            if connection is not None:
                connection.send({"type": "event", "runId": run_id, "phase": phase,
                                 "event": event, "data": data})
        emit("config.validated", "initialized", {"provider": "deepseek", "model": config.model,
              "thinking": "disabled", "stream": False, "maxTokens": 1024, "retry": 0,
              "executionMode": "real"})
        with GatewayClient(url=config.gateway_url, token=config.gateway_token,
                           timeout_seconds=config.tool_timeout_seconds) as gateway:
            result = NativeRuntime(model=model, adapter=gateway, admission=admission,
                                   run_timeout=config.run_timeout_seconds, emit=emit,
                                   relative_months=relative_months, allow_comparison=allow_comparison,
                                   allow_ranking=allow_ranking, allow_decline=allow_decline).run(
                                       question, run_id, require_previous_month_sales=payload.get("require_previous_month_sales") is True)
        return result.as_dict()
    finally:
        model.close()
