from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Mapping
from urllib.parse import urlsplit

from .budget import QA_EV18_ALLOCATION, RERUN_ALLOCATION, V1_WEB_ALLOCATIONS, WEB_ACCEPTANCE_POLICIES, WEB_V1_DAILY_ALLOCATION


class ConfigError(ValueError):
    pass


MODEL_TIMEOUT_SECONDS = 20
TOOL_TIMEOUT_SECONDS = 14
RUN_TIMEOUT_SECONDS = 60


@dataclass(frozen=True)
class TrustedConfig:
    api_key: str
    api_base_url: str
    model: str
    gateway_url: str
    gateway_token: str
    ledger_path: Path
    lock_path: Path
    trace_dir: Path
    authorization_id: str
    allocation_id: str
    model_timeout_seconds: int = MODEL_TIMEOUT_SECONDS
    tool_timeout_seconds: int = TOOL_TIMEOUT_SECONDS
    run_timeout_seconds: int = RUN_TIMEOUT_SECONDS
    enable_region_ranking: bool = True
    enable_decline_analysis: bool = False


def _required(env: Mapping[str, str], name: str) -> str:
    value = env.get(name, "")
    if not isinstance(value, str) or not value.strip():
        raise ConfigError(f"Missing required configuration: {name}")
    return value


def _gateway_url(base: str) -> str:
    parsed = urlsplit(base)
    if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "::1"}:
        raise ConfigError("Gateway must use loopback HTTP")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ConfigError("Gateway base URL contains forbidden components")
    if parsed.path not in {"", "/"}:
        raise ConfigError("Gateway base URL must not contain a path")
    if parsed.port is None:
        raise ConfigError("Gateway base URL requires an explicit port")
    return base.rstrip("/") + "/internal/tools/get_sales_metrics"


def load_config(env: Mapping[str, str]) -> TrustedConfig:
    if any(name in env for name in ("DATABASE_URL", "TEST_DATABASE_URL")):
        raise ConfigError("Database credentials are forbidden in the Agent environment")
    api_base = _required(env, "DEEPSEEK_BASE_URL")
    api = urlsplit(api_base)
    if api.scheme != "https" or api.hostname != "api.deepseek.com" or api.username or api.password:
        raise ConfigError("Model endpoint is not the approved DeepSeek endpoint")
    ledger = Path(_required(env, "AGENT_BUDGET_LEDGER_PATH")).expanduser()
    lock = Path(_required(env, "AGENT_BUDGET_LOCK_PATH")).expanduser()
    trace = Path(_required(env, "AGENT_TRACE_DIR")).expanduser()
    if not ledger.is_absolute() or not lock.is_absolute() or not trace.is_absolute():
        raise ConfigError("Runtime paths must be absolute")
    task_root = ledger.parent.parent
    if lock.parent != ledger.parent or trace.parent != task_root:
        raise ConfigError("Ledger, lock, and trace paths must share one task root")
    allocation = _required(env, "AGENT_ALLOCATION_ID")
    if allocation not in {"hello_llm", "hello_tool_calling", "engineer_e2e", "qa_e2e", "repair_reserve", RERUN_ALLOCATION, QA_EV18_ALLOCATION, *V1_WEB_ALLOCATIONS, *WEB_ACCEPTANCE_POLICIES}:
        raise ConfigError("Unknown allocation")
    return TrustedConfig(
        api_key=_required(env, "DEEPSEEK_API_KEY"),
        api_base_url=api_base.rstrip("/"),
        model=_required(env, "DEEPSEEK_MODEL"),
        gateway_url=_gateway_url(_required(env, "INTERNAL_TOOL_BASE_URL")),
        gateway_token=_required(env, "INTERNAL_TOOL_BEARER_TOKEN"),
        ledger_path=ledger,
        lock_path=lock,
        trace_dir=trace,
        authorization_id=_required(env, "AGENT_AUTHORIZATION_ID"),
        allocation_id=allocation,
        enable_region_ranking=env.get("ANALYSIS_S03", "1") == "1",
        enable_decline_analysis=allocation == WEB_V1_DAILY_ALLOCATION and env.get("ANALYSIS_S05", "1") == "1",
    )
