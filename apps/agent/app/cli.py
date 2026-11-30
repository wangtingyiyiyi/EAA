from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
import uuid
from typing import Sequence

from .budget import BudgetError, BudgetLedger
from .config import ConfigError, load_config
from .contracts import RunResult, RunStatus
from .observability import TraceError, TraceWriter
from .supervisor import Supervisor


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="eaa-agent")
    commands = root.add_subparsers(dest="command", required=True)
    for name in ("doctor", "budget"):
        command = commands.add_parser(name)
        command.add_argument("--format", choices=("text", "json"), default="text")
        if name == "doctor":
            command.add_argument("--trace", action="store_true")
    for name in ("hello-llm", "hello-tool-calling", "run"):
        command = commands.add_parser(name)
        if name != "hello-llm":
            command.add_argument("question")
        command.add_argument("--format", choices=("text", "json"), default="text")
        command.add_argument("--trace", action="store_true")
    return root


def _emit(value: dict, output_format: str) -> None:
    if output_format == "json":
        print(json.dumps(value, separators=(",", ":"), ensure_ascii=False))
    else:
        print("\n".join(f"{key}: {item}" for key, item in value.items()))


def exit_code_for_result(result: RunResult) -> int:
    if result.status is RunStatus.COMPLETED:
        return 0
    if result.status is RunStatus.TIMED_OUT:
        return 5
    return 1


def _run_controlled(command: str, question: str, config, ledger: BudgetLedger) -> tuple[dict, int]:
    run_id = f"run_{uuid.uuid4().hex}"
    try:
        trace = TraceWriter(config.trace_dir, run_id)
    except TraceError:
        return {"status": "failed", "run_id": run_id, "error": {"category": "trace",
                "code": "TRACE_FAILED", "safe_message": "证据记录不可用，本次查询未执行。"}}, 1
    phase_order = ["model"] if command in {"hello-llm", "hello-tool-calling"} else ["model", "tool", "model"]
    payload = {"command": command, "question": question, "phases": phase_order,
               "answerValidation": command == "run"}
    try:
        try:
            outcome = Supervisor(run_timeout=config.run_timeout_seconds).execute_controlled(
                "app.runtime:production_worker", payload, ledger=ledger, trace=trace,
                allocation_id=config.allocation_id, run_id=run_id)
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
    safe = {
        "DEADLINE_EXCEEDED": "执行超时，本次查询未完成。",
        "BUDGET_EXHAUSTED": "预算不足，本次查询未执行。",
        "CONTROL_FAILED": "受控执行失败，本次查询未完成。",
    }.get(code, "执行失败，本次没有可信结果。")
    exit_code = 5 if code == "DEADLINE_EXCEEDED" else 4 if code == "BUDGET_EXHAUSTED" else 1
    return {"status": "failed", "run_id": run_id, "error": {"category": "control", "code": code,
            "safe_message": safe}}, exit_code


def _dependency_status() -> dict[str, str]:
    return {name: ("ok" if importlib.util.find_spec(name) is not None else "missing")
            for name in ("httpx", "pydantic", "fastapi", "uvicorn", "pytest", "openai")}


def main(argv: Sequence[str] | None = None, env=None) -> int:
    arguments = parser().parse_args(argv)
    if getattr(arguments, "question", "x") == "":
        parser().error("question must not be empty")
    try:
        config = load_config(os.environ if env is None else env)
        ledger = BudgetLedger(config.ledger_path, config.lock_path, config.authorization_id)
        if arguments.command == "doctor":
            ledger.summary(config.allocation_id)
            dependencies = _dependency_status()
            status = "ok" if all(value == "ok" for value in dependencies.values()) else "failed"
            value = {"status": status, "connectivity": "NOT CHECKED",
                     "allocationId": config.allocation_id, "dependencies": dependencies,
                     "ledger": "valid", "loopback": "valid"}
            _emit(value, arguments.format)
            if arguments.trace:
                print(f"doctor: local checks complete; connectivity NOT CHECKED; dependencies={status}", file=sys.stderr)
            return 0 if status == "ok" else 3
        if arguments.command == "budget":
            _emit(ledger.summary(config.allocation_id), arguments.format)
            return 0
        value, code = _run_controlled(arguments.command, getattr(arguments, "question", ""), config, ledger)
        _emit(value, arguments.format)
        return code
    except KeyboardInterrupt:
        print("已中断并完成本地清理。", file=sys.stderr)
        return 130
    except ConfigError:
        _emit({"status": "failed", "code": "CONFIG_INVALID",
               "message": "可信配置不完整或无效。"}, arguments.format)
        return 3
    except BudgetError:
        _emit({"status": "failed", "code": "BUDGET_LEDGER_INVALID",
               "message": "预算账本缺失或无效。"}, arguments.format)
        return 4


if __name__ == "__main__":
    raise SystemExit(main())
