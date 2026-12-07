import os
import re
import sqlite3
from collections.abc import Callable
from contextlib import asynccontextmanager
from hmac import compare_digest
from threading import Lock
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .analysis import MAX_QUESTION_LENGTH, analysis_error, run_configured_analysis
from .budget import BudgetLedger, WEB_V1_DAILY_ALLOCATION, WEB_V1_DEMO_ACTOR, WEB_V1_DEMO_ALLOCATION
from .config import load_config
from .contracts import ContractError, strict_json_loads
from .conversation import Analyze, DailyConversation

_UUID4 = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


def _valid_id(value: object) -> bool:
    return isinstance(value, str) and _UUID4.fullmatch(value) is not None


class HealthResponse(BaseModel):
    service: Literal["agent"] = "agent"
    status: Literal["ok"] = "ok"


def create_app(web_token: str, execute: Callable[[str], tuple[int, dict]], *, v1_demo: bool = False,
               daily: DailyConversation | None = None, execute_daily: Analyze | None = None) -> FastAPI:
    if daily is not None and execute_daily is None:
        raise ValueError("Daily analysis requires a controlled executor")
    @asynccontextmanager
    async def lifespan(_):
        try:
            yield
        finally:
            if daily is not None:
                daily.close()

    app = FastAPI(title="Enterprise Analytics Agent", version="0.1.0", lifespan=lifespan)
    active_run = Lock()

    def fail(code: str) -> JSONResponse:
        status, payload = analysis_error(code)
        return JSONResponse(payload, status_code=status)

    def authorization_error(request: Request) -> str | None:
        if len(web_token.encode("utf-8")) < 32:
            return "ANALYSIS_DISABLED"
        provided = request.headers.get("authorization", "").encode("utf-8")
        if not compare_digest(provided, f"Bearer {web_token}".encode("utf-8")):
            return "FORBIDDEN"
        if (v1_demo or daily is not None) and request.headers.get("x-eaa-demo-actor") != WEB_V1_DEMO_ACTOR:
            return "FORBIDDEN"
        return None

    async def read_object(request: Request) -> dict | None:
        if request.headers.get("content-type", "").split(";", 1)[0].lower() != "application/json":
            return None
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw) > 8192:
                return None
        try:
            body = strict_json_loads(raw.decode("utf-8"))
        except (ContractError, UnicodeDecodeError, RecursionError):
            return None
        return body if isinstance(body, dict) else None

    async def read_submission(request: Request, *, conversation_turn: bool = False) -> dict | None:
        body = await read_object(request)
        fields = {"question", "requestId", "conversationId"} if conversation_turn else {"question"}
        if body is None or set(body) != fields or not isinstance(body["question"], str):
            return None
        body["question"] = body["question"].strip()
        if not 1 <= len(body["question"]) <= MAX_QUESTION_LENGTH:
            return None
        if conversation_turn and not (_valid_id(body["requestId"]) and _valid_id(body["conversationId"])):
            return None
        return body

    @app.get("/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse()

    @app.post("/internal/analysis/run")
    async def analyze(request: Request) -> JSONResponse:
        if daily is not None:
            return fail("ANALYSIS_DISABLED")
        if code := authorization_error(request):
            return fail(code)
        body = await read_submission(request)
        if body is None:
            return fail("INVALID_QUESTION")
        if not active_run.acquire(blocking=False):
            return fail("ANALYSIS_BUSY")
        try:
            status, payload = await run_in_threadpool(execute, body["question"])
            return JSONResponse(payload, status_code=status)
        finally:
            active_run.release()

    async def conversation_history(request: Request, conversation_id: str | None = None) -> JSONResponse:
        if daily is None:
            return fail("ANALYSIS_DISABLED")
        if code := authorization_error(request):
            return fail(code)
        if conversation_id is not None and not _valid_id(conversation_id):
            return fail("CONVERSATION_NOT_FOUND")
        try:
            history = await run_in_threadpool(daily.history, conversation_id)
            return fail("CONVERSATION_NOT_FOUND") if history is None else JSONResponse(history)
        except sqlite3.Error:
            return fail("CONVERSATION_UNAVAILABLE")

    @app.get("/internal/analysis/conversation")
    async def conversation(request: Request) -> JSONResponse:
        return await conversation_history(request)

    @app.get("/internal/analysis/conversation/{conversation_id}")
    async def saved_conversation(request: Request, conversation_id: str) -> JSONResponse:
        return await conversation_history(request, conversation_id)

    @app.post("/internal/analysis/conversation/new")
    async def start_conversation(request: Request) -> JSONResponse:
        if daily is None:
            return fail("ANALYSIS_DISABLED")
        if code := authorization_error(request):
            return fail(code)
        body = await read_object(request)
        if body is None or set(body) != {"conversationId"} or not _valid_id(body["conversationId"]):
            return fail("CONVERSATION_NOT_FOUND")
        try:
            status, payload = await run_in_threadpool(daily.start_new, body["conversationId"])
            return JSONResponse(payload, status_code=status)
        except sqlite3.Error:
            return fail("CONVERSATION_UNAVAILABLE")

    @app.post("/internal/analysis/conversation/turns")
    async def submit_daily(request: Request) -> JSONResponse:
        if daily is None or execute_daily is None:
            return fail("ANALYSIS_DISABLED")
        if code := authorization_error(request):
            return fail(code)
        body = await read_submission(request, conversation_turn=True)
        if body is None:
            return fail("INVALID_QUESTION")
        try:
            status, payload = await run_in_threadpool(
                daily.submit, body["conversationId"], body["requestId"], body["question"], execute_daily)
            return JSONResponse(payload, status_code=status)
        except sqlite3.Error:
            return fail("CONVERSATION_UNAVAILABLE")

    @app.post("/internal/analysis/conversation/turns/{request_id}/stop")
    async def stop_daily(request: Request, request_id: str) -> JSONResponse:
        if daily is None:
            return fail("ANALYSIS_DISABLED")
        if code := authorization_error(request):
            return fail(code)
        if not _valid_id(request_id):
            return fail("TURN_NOT_FOUND")
        try:
            status, payload = await run_in_threadpool(daily.stop, request_id)
            return JSONResponse(payload, status_code=status)
        except sqlite3.Error:
            return fail("CONVERSATION_UNAVAILABLE")

    return app


def configured_app() -> FastAPI:
    env = dict(os.environ)
    allocation = env.get("AGENT_ALLOCATION_ID")
    daily = None
    if allocation == WEB_V1_DAILY_ALLOCATION:
        config = load_config(env)
        # Provisioning is a separate gate. Refuse to open conversation storage with a different ledger.
        BudgetLedger(config.ledger_path, config.lock_path, config.authorization_id).summary(allocation)
        daily = DailyConversation(config.trace_dir.parent / "conversation.sqlite3")
    return create_app(env.get("AGENT_WEB_RUN_TOKEN", ""),
                      lambda question: run_configured_analysis(question, env),
                      v1_demo=allocation == WEB_V1_DEMO_ALLOCATION, daily=daily,
                      execute_daily=lambda question, execution: run_configured_analysis(question, env, execution))


app = configured_app()
