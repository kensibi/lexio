from typing import Generic, TypeVar
from pydantic import BaseModel

T = TypeVar("T")


class ErrorResponse(BaseModel):
    error: str
    detail: str | None = None


class PaginatedResponse(BaseModel, Generic[T]):
    data: list[T]
    total: int
    page: int
    page_size: int


# Plan-based entitlement defaults, keyed by `organisations.plan`.
# Shared across dashboard/billing.py (GET /billing/entitlement) and
# sdk/quotas.py (GET /sdk/quotas) — keep both endpoints' behaviour in sync
# by updating this single source of truth.
PLAN_DEFAULTS = {
    "free": {"concurrentComparisons": 2},
    "pro": {"concurrentComparisons": 10},
    "team": {"concurrentComparisons": 50},
    "enterprise": {"concurrentComparisons": 200},
}
