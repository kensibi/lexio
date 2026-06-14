from __future__ import annotations
import os
from dataclasses import dataclass, field
from typing import Any

import httpx

from .errors import (
    LexioAuthenticationError,
    LexioNetworkError,
    LexioRateLimitError,
)
from .retry import with_retry, async_with_retry

DEFAULT_BASE_URL = "https://api.lexio.dev/functions/v1"
# Regression calls are synchronous and can take ~60 s for large test suites.
DEFAULT_TIMEOUT = 120.0


@dataclass
class RegressionTestCase:
    """A single test case for regression evaluation."""

    inputs: dict[str, str] = field(default_factory=dict)
    """Variable values to interpolate into the prompt template."""
    reference_answer: str | None = None
    """Optional golden answer used by the evaluator as a reference."""


@dataclass
class RegressionCaseResult:
    inputs: dict[str, str]
    baseline_output: str
    candidate_output: str
    baseline_score: float
    """Normalised 0–1 score for the stable baseline output."""
    candidate_score: float
    """Normalised 0–1 score for the candidate output."""
    delta: float
    """candidate_score − baseline_score. Negative means regression."""


@dataclass
class RegressionResult:
    passed: bool
    """True if delta >= threshold."""
    prompt_slug: str
    baseline_version: int
    candidate_version: int
    baseline_score: float
    """Average normalised score (0–1) across all test cases for the baseline."""
    candidate_score: float
    """Average normalised score (0–1) across all test cases for the candidate."""
    delta: float
    """candidate_score − baseline_score. Negative means regression."""
    threshold: float
    results: list[RegressionCaseResult] = field(default_factory=list)


def _raise_for_response(res: httpx.Response) -> None:
    if res.status_code == 401:
        raise LexioAuthenticationError()
    if res.status_code == 429:
        retry_after_ms = int(float(res.headers.get("retry-after", "0")) * 1000)
        raise LexioRateLimitError(retry_after_ms)
    if res.is_error:
        try:
            msg = res.json().get("error", res.text[:500])
        except Exception:
            msg = res.text[:500]
        raise LexioNetworkError(f"Lexio API error {res.status_code}: {msg}")


def _parse_result(raw: dict[str, Any]) -> RegressionResult:
    return RegressionResult(
        passed=raw["passed"],
        prompt_slug=raw["prompt_slug"],
        baseline_version=raw["baseline_version"],
        candidate_version=raw["candidate_version"],
        baseline_score=float(raw["baseline_score"]),
        candidate_score=float(raw["candidate_score"]),
        delta=float(raw["delta"]),
        threshold=float(raw["threshold"]),
        results=[
            RegressionCaseResult(
                inputs=r["inputs"],
                baseline_output=r["baseline_output"],
                candidate_output=r["candidate_output"],
                baseline_score=float(r["baseline_score"]),
                candidate_score=float(r["candidate_score"]),
                delta=float(r["delta"]),
            )
            for r in raw.get("results", [])
        ],
    )


class LexioRegressionClient:
    """
    Synchronous client for Lexio prompt regression checks.

    Usage::

        client = LexioRegressionClient(api_key="lx_...")
        result = client.check_regression(
            prompt_slug="my-prompt",
            candidate_label="pr-42",
            test_cases=[
                RegressionTestCase(inputs={"name": "Alice"}, reference_answer="Hello Alice"),
            ],
        )
        if not result.passed:
            raise SystemExit(f"Regression detected: delta={result.delta:.2%}")
    """

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = DEFAULT_TIMEOUT,
    ) -> None:
        key = api_key or os.environ.get("LEXIO_API_KEY")
        if not key:
            raise ValueError(
                "LEXIO_API_KEY is required. Pass api_key= or set the LEXIO_API_KEY env var."
            )
        self._base_url = base_url.rstrip("/")
        self._http = httpx.Client(
            timeout=timeout,
            headers={
                "x-api-key": key,
                "Content-Type": "application/json",
            },
        )

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> "LexioRegressionClient":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()

    def check_regression(
        self,
        prompt_slug: str,
        test_cases: list[RegressionTestCase],
        *,
        candidate_label: str | None = None,
        candidate_version: int | None = None,
        model_id: str | None = None,
        eval_criteria: list[dict[str, str]] | None = None,
        threshold: float = 0.0,
    ) -> RegressionResult:
        """
        Run both the stable baseline and the candidate version against every
        test case, score each output with the LLM judge, and return an
        aggregated pass/fail verdict.

        One of ``candidate_label`` or ``candidate_version`` is required.

        ``threshold`` is the minimum allowed delta (candidate − baseline).
        Default ``0.0`` means the candidate must match or beat the baseline.
        Pass ``-0.05`` to tolerate up to a 5 % drop.
        """
        if candidate_label is None and candidate_version is None:
            raise ValueError("Either candidate_label or candidate_version is required.")

        body: dict[str, Any] = {
            "prompt_slug": prompt_slug,
            "candidate_label": candidate_label,
            "candidate_version": candidate_version,
            "model_id": model_id,
            "eval_criteria": eval_criteria,
            "test_cases": [
                {"inputs": tc.inputs, "reference_answer": tc.reference_answer}
                for tc in test_cases
            ],
            "threshold": threshold,
        }

        def _do() -> Any:
            res = self._http.post(f"{self._base_url}/prompt-regression", json=body)
            _raise_for_response(res)
            return res.json()

        return _parse_result(with_retry(_do))


class AsyncLexioRegressionClient:
    """
    Async (asyncio) client for Lexio prompt regression checks.

    Usage::

        async with AsyncLexioRegressionClient() as client:
            result = await client.check_regression(
                prompt_slug="my-prompt",
                candidate_label="pr-42",
                test_cases=[RegressionTestCase(inputs={"name": "Alice"})],
            )
        if not result.passed:
            raise SystemExit(f"Regression: delta={result.delta:.2%}")
    """

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = DEFAULT_TIMEOUT,
    ) -> None:
        key = api_key or os.environ.get("LEXIO_API_KEY")
        if not key:
            raise ValueError(
                "LEXIO_API_KEY is required. Pass api_key= or set the LEXIO_API_KEY env var."
            )
        self._base_url = base_url.rstrip("/")
        self._http = httpx.AsyncClient(
            timeout=timeout,
            headers={
                "x-api-key": key,
                "Content-Type": "application/json",
            },
        )

    async def aclose(self) -> None:
        await self._http.aclose()

    async def __aenter__(self) -> "AsyncLexioRegressionClient":
        return self

    async def __aexit__(self, *_: Any) -> None:
        await self.aclose()

    async def check_regression(
        self,
        prompt_slug: str,
        test_cases: list[RegressionTestCase],
        *,
        candidate_label: str | None = None,
        candidate_version: int | None = None,
        model_id: str | None = None,
        eval_criteria: list[dict[str, str]] | None = None,
        threshold: float = 0.0,
    ) -> RegressionResult:
        """Async equivalent of :meth:`LexioRegressionClient.check_regression`."""
        if candidate_label is None and candidate_version is None:
            raise ValueError("Either candidate_label or candidate_version is required.")

        body: dict[str, Any] = {
            "prompt_slug": prompt_slug,
            "candidate_label": candidate_label,
            "candidate_version": candidate_version,
            "model_id": model_id,
            "eval_criteria": eval_criteria,
            "test_cases": [
                {"inputs": tc.inputs, "reference_answer": tc.reference_answer}
                for tc in test_cases
            ],
            "threshold": threshold,
        }

        async def _do() -> Any:
            res = await self._http.post(f"{self._base_url}/prompt-regression", json=body)
            _raise_for_response(res)
            return res.json()

        return _parse_result(await async_with_retry(_do))
