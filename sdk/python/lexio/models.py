from __future__ import annotations
from dataclasses import dataclass, field
from typing import Any, TypedDict


@dataclass
class EntitlementStatus:
    plan: str
    org_id: str
    team_id: str | None
    byok_enabled: bool
    remaining_tokens: int
    reset_at: str
    concurrent_comparisons_allowed: int


@dataclass
class PromptResult:
    slug: str
    version: int
    tag: str | None
    text: str
    model_hints: list[str]
    cached_at: str | None
    _variables_schema: dict[str, Any] = field(default_factory=dict)


@dataclass
class EvaluatorScore:
    composite_score: float
    component_scores: dict[str, float]


@dataclass
class TestResult:
    prompt_slug: str | None
    prompt_version_id: str
    prompt_tag: str | None
    model_id: str
    output: str
    input_tokens: int
    output_tokens: int
    total_tokens: int
    estimated_cost_usd: float
    latency_ms: int
    evaluator_score: EvaluatorScore | None
    error_message: str | None
    invocation_source: str


@dataclass
class TestRunResult:
    run_id: str
    status: str
    results: list[TestResult] = field(default_factory=list)


@dataclass
class PromptEntry:
    slug: str | None = None
    prompt_version_id: str | None = None
    tag: str | None = None
    version: int | None = None
    variables: dict[str, str] | None = None


@dataclass
class RunTestsConfig:
    prompts: list[PromptEntry]
    models: list[str]
    evaluator: bool = False
    reference_answer: str | None = None
    async_mode: bool = False
    idempotency_key: str | None = None
    max_estimated_cost_usd: float | None = None
    byok_keys: dict[str, str] | None = None


class EvalCriterion(TypedDict, total=False):
    """A judge criterion for scored comparisons. ``name`` is required."""
    name: str
    description: str | None
    weight: float


@dataclass
class ComparisonResponse:
    comparison_id: str
    status: str


@dataclass
class PromptMetadata:
    slug: str
    latest_version: int
    tags: list[str]
    created_at: str
    updated_at: str


@dataclass
class PaginatedList:
    data: list[Any]
    total: int
    page: int
    page_size: int


@dataclass
class VersionRef:
    id: str
    version_number: int


@dataclass
class PromotionResult:
    """Outcome of promote() / rollback()."""

    prompt_id: str
    slug: str
    action: str  # "promote" | "rollback"
    changed: bool  # False for a dry run or when the version was already live
    already_live: bool
    dry_run: bool
    from_version: VersionRef | None  # what was live before (None for a first promotion)
    to_version: VersionRef
    event_id: str | None
    request_id: str | None  # use with GET /sdk/trace/{request_id}


@dataclass
class PromotionEvent:
    id: str
    kind: str  # "promote" | "rollback"
    from_version: int | None
    to_version: int
    actor_type: str  # "user" | "api_key"
    actor_id: str | None
    api_key_id: str | None
    request_id: str | None
    created_at: str
