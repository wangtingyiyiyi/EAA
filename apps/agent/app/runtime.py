from __future__ import annotations

import json
import os
import re
import time
import uuid
from decimal import Decimal
from typing import Any, Protocol

from .contracts import (
    AgentState, ContractError, FinalSalesAnswer, Period, RunError, RunPhase, RunResult, RunStatus, SalesEvidence,
    strict_json_loads,
)
from .prompts import SYSTEM_PROMPT
from .tools import evidence_projection, validate_tool_batch


class Model(Protocol):
    def first_round(self, messages: list[dict[str, Any]]): ...
    def second_round(self, messages: list[dict[str, Any]]): ...


class Adapter(Protocol):
    def execute(self, period: Period, tool_call_id: str) -> SalesEvidence: ...


class Admission(Protocol):
    def request(self, phase: str, attempt_id: str) -> float: ...
    def complete(self, phase: str, attempt_id: str, outcome: str = "succeeded") -> None: ...


_MONEY = re.compile(r"^(0|[1-9][0-9]*)\.[0-9]{2}$")
_COUNT = re.compile(r"^(0|[1-9][0-9]*)$")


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


def render_answer(answer: FinalSalesAnswer) -> str:
    from .tools import parse_timestamp
    from zoneinfo import ZoneInfo
    start = parse_timestamp(answer.current_period.start).astimezone(ZoneInfo("Asia/Shanghai"))
    amount = Decimal(answer.sales_amount)
    return f"{start.year} 年 {start.month} 月已支付销售额为 ¥{amount:,.2f}，订单数为 {answer.order_count} 笔。"


class NativeRuntime:
    def __init__(self, *, model: Model, adapter: Adapter, clock=time.monotonic, run_timeout: float = 60.0,
                 admission: Admission | None = None):
        self.model, self.adapter, self.clock, self.run_timeout, self.admission = model, adapter, clock, run_timeout, admission
        self.raw_final_content: str | None = None
        self.last_evidence: SalesEvidence | None = None

    def run(self, question: str, run_id: str | None = None) -> RunResult:
        started = self.clock()
        self.raw_final_content = None
        self.last_evidence = None
        state = AgentState(run_id or str(uuid.uuid4()), question, deadline=started + self.run_timeout)
        state.messages = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": question}]
        try:
            state.status, state.phase = RunStatus.RUNNING, RunPhase.MODEL
            self._deadline(state)
            state.model_attempts += 1
            if self.admission:
                self.admission.request("model", f"{state.run_id}:model:1")
            first = self.model.first_round(state.messages)
            if self.admission:
                self.admission.complete("model", f"{state.run_id}:model:1")
            call, period = validate_tool_batch(first.tool_calls)
            self._deadline(state)
            state.phase = RunPhase.TOOL
            state.tool_attempts += 1
            if self.admission:
                self.admission.request("tool", call.id)
            evidence = self.adapter.execute(period, call.id)
            if self.admission:
                self.admission.complete("tool", call.id)
            state.evidence = evidence
            self.last_evidence = evidence
            assistant = {"role": "assistant", "content": first.content, "tool_calls": [{
                "id": call.id, "type": "function", "function": {"name": call.name, "arguments": call.arguments}
            }]}
            tool_message = {"role": "tool", "tool_call_id": call.id,
                            "content": json.dumps(evidence_projection(evidence), ensure_ascii=False, separators=(",", ":"))}
            state.messages.extend([assistant, tool_message])
            self._deadline(state)
            state.phase = RunPhase.MODEL
            state.model_attempts += 1
            if self.admission:
                self.admission.request("model", f"{state.run_id}:model:2")
            second = self.model.second_round(state.messages)
            if self.admission:
                self.admission.complete("model", f"{state.run_id}:model:2")
            if second.tool_calls or second.content is None:
                raise ContractError("Second model response may not call a tool")
            state.phase = RunPhase.VALIDATING
            final = validate_final_answer(second.content, evidence)
            self.raw_final_content = second.content
            state.final_answer = render_answer(final)
            self._deadline(state)
            state.status, state.phase = RunStatus.COMPLETED, RunPhase.FINISHED
            return self._result(state, started)
        except TimeoutError:
            state.status, state.phase = RunStatus.TIMED_OUT, RunPhase.FINISHED
            state.error = RunError("deadline", "DEADLINE_EXCEEDED", "执行超时，本次查询未完成。")
        except ContractError:
            state.status, state.phase = RunStatus.FAILED, RunPhase.FINISHED
            code = "ANSWER_VALIDATION_FAILED" if state.model_attempts == 2 and state.evidence else "TOOL_ARGUMENTS_INVALID"
            state.error = RunError("protocol", code, "响应未通过安全契约校验，本次查询未完成。")
        except Exception as error:
            state.status, state.phase = RunStatus.FAILED, RunPhase.FINISHED
            code = getattr(error, "code", "INTERNAL_ERROR")
            state.error = RunError("execution", str(code), "查询执行失败，本次没有可信结果。")
        return self._result(state, started)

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
    model = DeepSeekClient(api_key=config.api_key, base_url=config.api_base_url,
                           model=config.model, timeout=config.model_timeout_seconds)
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
        with GatewayClient(url=config.gateway_url, token=config.gateway_token,
                           timeout_seconds=config.tool_timeout_seconds) as gateway:
            result = NativeRuntime(model=model, adapter=gateway, admission=admission,
                                   run_timeout=config.run_timeout_seconds).run(question, run_id)
        return result.as_dict()
    finally:
        model.close()
