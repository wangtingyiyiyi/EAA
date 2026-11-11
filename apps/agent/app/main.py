from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(title="Enterprise Analytics Agent", version="0.1.0")


class HealthResponse(BaseModel):
    service: Literal["agent"] = "agent"
    status: Literal["ok"] = "ok"


@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse()
