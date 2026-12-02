from __future__ import annotations

import json
from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class ContractError(ValueError):
    pass


def _pairs(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ContractError("Duplicate JSON key")
        result[key] = value
    return result


def _nonfinite(value: str) -> None:
    raise ContractError("Non-finite JSON value")


def strict_json_loads(raw: str) -> Any:
    try:
        return json.loads(raw, object_pairs_hook=_pairs, parse_constant=_nonfinite)
    except ContractError:
        raise
    except (json.JSONDecodeError, TypeError, ValueError) as error:
        raise ContractError("Invalid JSON") from error


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: str


@dataclass(frozen=True)
class ModelUsage:
    prompt_tokens: int | None
    completion_tokens: int | None
    total_tokens: int | None


@dataclass(frozen=True)
class ModelReply:
    response_id: str
    finish_reason: str
    content: str | None
    tool_calls: tuple[ToolCall, ...]
    usage: ModelUsage | None
    model: str | None = None


@dataclass(frozen=True)
class Period:
    start: str
    end_exclusive: str

    def as_wire(self) -> dict[str, str]:
        return {"start": self.start, "endExclusive": self.end_exclusive}


@dataclass(frozen=True)
class SalesComparison:
    baseline_period: Period
    baseline_sales_amount: str
    sales_amount_delta: str
    sales_rate_percent: str | None
    baseline_truncated: bool
    basis: str = "previous_month_same_progress"
    baseline_order_count: str | None = None

    def as_wire(self) -> dict[str, Any]:
        return {
            "basis": self.basis,
            "baselinePeriod": self.baseline_period.as_wire(),
            "baselineSalesAmount": self.baseline_sales_amount,
            "salesAmountDelta": self.sales_amount_delta,
            "salesRatePercent": self.sales_rate_percent,
            "baselineTruncated": self.baseline_truncated,
        }


@dataclass(frozen=True)
class SalesEvidence:
    analysis_id: str
    analysis_as_of: str
    dataset_version: str
    metric_definition_version: str
    calculation_version: str
    current_period: Period
    timezone: str
    currency: str
    metric: str
    coverage_status: str
    sales_amount: str
    order_count: str
    average_order_value: str | None
    matching: str
    warnings: tuple[str, ...]
    tool_call_id: str
    comparison: SalesComparison | None = None
    east_china_region_id: str | None = None
    decline_dimension: str | None = None


@dataclass(frozen=True)
class RegionRankingIntent:
    def as_wire(self) -> dict[str, str]:
        return {"kind": "current_month"}


@dataclass(frozen=True)
class RegionRankingEvidence:
    analysis_id: str
    context: dict[str, Any]
    sales_amount: str
    regions: tuple[dict[str, str], ...]

    def as_projection(self) -> dict[str, Any]:
        return {
            "context": self.context,
            "current": {"salesAmount": self.sales_amount},
            "ranking": {"regions": list(self.regions)},
        }


@dataclass(frozen=True)
class FinalSalesAnswer:
    metric: str
    currency: str
    current_period: Period
    sales_amount: str
    order_count: str


class RunStatus(str, Enum):
    INITIALIZED = "initialized"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    TIMED_OUT = "timed_out"


class RunPhase(str, Enum):
    MODEL = "model"
    TOOL = "tool"
    VALIDATING = "validating"
    FINISHED = "finished"


@dataclass(frozen=True)
class RunError:
    category: str
    code: str
    safe_message: str


@dataclass(frozen=True)
class RunResult:
    run_id: str
    status: RunStatus
    answer: str | None
    error: RunError | None
    model_attempts: int
    tool_attempts: int
    duration_ms: int
    analysis_id: str | None

    def as_dict(self) -> dict[str, Any]:
        return {
            "run_id": self.run_id,
            "status": self.status.value,
            "answer": self.answer,
            "error": None if self.error is None else {
                "category": self.error.category,
                "code": self.error.code,
                "safe_message": self.error.safe_message,
            },
            "model_attempts": self.model_attempts,
            "tool_attempts": self.tool_attempts,
            "duration_ms": self.duration_ms,
            "analysis_id": self.analysis_id,
        }


@dataclass
class AgentState:
    run_id: str
    user_input: str
    messages: list[dict[str, Any]] = field(default_factory=list)
    status: RunStatus = RunStatus.INITIALIZED
    phase: RunPhase | None = None
    model_attempts: int = 0
    tool_attempts: int = 0
    deadline: float = 0.0
    evidence: SalesEvidence | RegionRankingEvidence | None = None
    final_answer: str | None = None
    error: RunError | None = None


@dataclass(frozen=True)
class EvaluationCheck:
    check_id: str
    status: str
    expected: str
    observed: str
    evidence_ref: str | None


@dataclass(frozen=True)
class EvaluationReport:
    case_id: str
    run_id: str
    status: str
    checks: tuple[EvaluationCheck, ...]
