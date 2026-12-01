import os
from collections.abc import Callable
from hmac import compare_digest
from threading import Lock
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .analysis import MAX_QUESTION_LENGTH, analysis_error, run_configured_analysis
from .contracts import ContractError, strict_json_loads


class HealthResponse(BaseModel):
    service: Literal["agent"] = "agent"
    status: Literal["ok"] = "ok"


def create_app(web_token: str, execute: Callable[[str], tuple[int, dict]]) -> FastAPI:
    app = FastAPI(title="Enterprise Analytics Agent", version="0.1.0")
    active_run = Lock()

    @app.get("/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse()

    @app.post("/internal/analysis/run")
    async def analyze(request: Request) -> JSONResponse:
        def fail(code: str) -> JSONResponse:
            status, payload = analysis_error(code)
            return JSONResponse(payload, status_code=status)

        if len(web_token.encode("utf-8")) < 32:
            return fail("ANALYSIS_DISABLED")
        provided = request.headers.get("authorization", "").encode("utf-8")
        if not compare_digest(provided, f"Bearer {web_token}".encode("utf-8")):
            return fail("FORBIDDEN")
        if request.headers.get("content-type", "").split(";", 1)[0].lower() != "application/json":
            return fail("INVALID_QUESTION")
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw) > 8192:
                return fail("INVALID_QUESTION")
        try:
            body = strict_json_loads(raw.decode("utf-8"))
        except (ContractError, UnicodeDecodeError, RecursionError):
            return fail("INVALID_QUESTION")
        if not isinstance(body, dict) or set(body) != {"question"} or not isinstance(body["question"], str):
            return fail("INVALID_QUESTION")
        question = body["question"].strip()
        if not 1 <= len(question) <= MAX_QUESTION_LENGTH:
            return fail("INVALID_QUESTION")
        if not active_run.acquire(blocking=False):
            return fail("ANALYSIS_BUSY")
        try:
            status, payload = await run_in_threadpool(execute, question)
            return JSONResponse(payload, status_code=status)
        finally:
            active_run.release()

    return app


app = create_app(os.environ.get("AGENT_WEB_RUN_TOKEN", ""),
                 lambda question: run_configured_analysis(question, dict(os.environ)))
