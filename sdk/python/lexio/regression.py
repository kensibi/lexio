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

DEFAULT_BASE_URL = "https://app.lexio.studio/functions/v1"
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


@dataclass
class TollgatePromptSpec:
    slug: str
    test_cases: list[RegressionTestCase]
    candidate_label: str | None = None
    candidate_version: int | None = None
    eval_criteria: list[dict[str, str]] | None = None


@dataclass
class TollgatePromptResult(RegressionResult):
    slug: str = ""


@dataclass
class TollgateResult:
    passed: bool
    """True only when every prompt passes."""
    passed_count: int
    failed_count: int
    summary: str
    """Human-readable one-liner, e.g. '2/3 prompts passed regression check'."""
    results: list[TollgatePromptResult] = field(default_factory=list)
    environment: str | None = None


@dataclass
class PRCommitResult(RegressionResult):
    pr_number: int = 0
    candidate_label: str = ""
    status_line: str = ""
    """
    Single-line status string ready to log or surface as a commit status,
    e.g. '✓ PASS my-prompt: +2.3% vs stable (v3)'
    or   '✗ FAIL my-prompt: -6.1% vs stable (v3) — threshold: -5.0%'
    """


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

    def check_pipeline_tollgate(
        self,
        prompts: list[TollgatePromptSpec],
        *,
        model_id: str | None = None,
        threshold: float = 0.0,
        environment: str | None = None,
    ) -> TollgateResult:
        """
        Gate a deployment pipeline by checking multiple prompts sequentially.
        All prompts must pass for ``result.passed`` to be ``True``.

        Failed individual checks are collected and never raise — inspect
        ``result.results`` for per-prompt details.

        ``threshold`` defaults to ``0.0`` (zero regression tolerance for
        deployment gates).
        """
        results: list[TollgatePromptResult] = []
        for spec in prompts:
            try:
                base = self.check_regression(
                    spec.slug,
                    spec.test_cases,
                    candidate_label=spec.candidate_label,
                    candidate_version=spec.candidate_version,
                    model_id=model_id,
                    eval_criteria=spec.eval_criteria,
                    threshold=threshold,
                )
                results.append(TollgatePromptResult(
                    slug=spec.slug,
                    passed=base.passed,
                    prompt_slug=base.prompt_slug,
                    baseline_version=base.baseline_version,
                    candidate_version=base.candidate_version,
                    baseline_score=base.baseline_score,
                    candidate_score=base.candidate_score,
                    delta=base.delta,
                    threshold=base.threshold,
                    results=base.results,
                ))
            except Exception:
                results.append(TollgatePromptResult(
                    slug=spec.slug,
                    passed=False,
                    prompt_slug=spec.slug,
                    baseline_version=0,
                    candidate_version=0,
                    baseline_score=0.0,
                    candidate_score=0.0,
                    delta=-1.0,
                    threshold=threshold,
                ))

        passed_count = sum(1 for r in results if r.passed)
        failed_count = len(results) - passed_count
        passed = failed_count == 0
        env_suffix = f" ({environment})" if environment else ""
        summary = (
            f"All {passed_count} prompt{'s' if passed_count != 1 else ''} passed"
            f" regression check{env_suffix}."
            if passed
            else f"{failed_count} of {len(results)} prompt{'s' if len(results) != 1 else ''}"
            f" failed regression check{env_suffix}."
        )
        return TollgateResult(
            passed=passed,
            passed_count=passed_count,
            failed_count=failed_count,
            summary=summary,
            results=results,
            environment=environment,
        )

    def check_pr_commit(
        self,
        prompt_slug: str,
        pr_number: int,
        test_cases: list[RegressionTestCase],
        *,
        model_id: str | None = None,
        eval_criteria: list[dict[str, str]] | None = None,
        threshold: float = -0.05,
    ) -> PRCommitResult:
        """
        Quick regression check designed for PR commit hooks.
        ``candidate_label`` is formed automatically as ``pr-<pr_number>``.
        Default threshold is ``-0.05`` (5 % slack), looser than the deployment gate.

        Use ``result.status_line`` as a log message or commit-status description.
        """
        candidate_label = f"pr-{pr_number}"
        base = self.check_regression(
            prompt_slug,
            test_cases,
            candidate_label=candidate_label,
            model_id=model_id,
            eval_criteria=eval_criteria,
            threshold=threshold,
        )
        sign = "+" if base.delta >= 0 else ""
        icon = "✓" if base.passed else "✗"
        verdict = "PASS" if base.passed else "FAIL"
        status_line = (
            f"{icon} {verdict} {prompt_slug}: {sign}{base.delta * 100:.1f}%"
            f" vs stable (v{base.baseline_version})"
        )
        if not base.passed:
            status_line += f" — threshold: {threshold * 100:.1f}%"

        return PRCommitResult(
            passed=base.passed,
            prompt_slug=base.prompt_slug,
            baseline_version=base.baseline_version,
            candidate_version=base.candidate_version,
            baseline_score=base.baseline_score,
            candidate_score=base.candidate_score,
            delta=base.delta,
            threshold=base.threshold,
            results=base.results,
            pr_number=pr_number,
            candidate_label=candidate_label,
            status_line=status_line,
        )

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

    async def check_pipeline_tollgate(
        self,
        prompts: list[TollgatePromptSpec],
        *,
        model_id: str | None = None,
        threshold: float = 0.0,
        environment: str | None = None,
    ) -> TollgateResult:
        """Async equivalent of :meth:`LexioRegressionClient.check_pipeline_tollgate`.
        All prompts are checked concurrently."""
        import asyncio

        async def _check(spec: TollgatePromptSpec) -> TollgatePromptResult:
            try:
                base = await self.check_regression(
                    spec.slug,
                    spec.test_cases,
                    candidate_label=spec.candidate_label,
                    candidate_version=spec.candidate_version,
                    model_id=model_id,
                    eval_criteria=spec.eval_criteria,
                    threshold=threshold,
                )
                return TollgatePromptResult(
                    slug=spec.slug,
                    passed=base.passed,
                    prompt_slug=base.prompt_slug,
                    baseline_version=base.baseline_version,
                    candidate_version=base.candidate_version,
                    baseline_score=base.baseline_score,
                    candidate_score=base.candidate_score,
                    delta=base.delta,
                    threshold=base.threshold,
                    results=base.results,
                )
            except Exception:
                return TollgatePromptResult(
                    slug=spec.slug,
                    passed=False,
                    prompt_slug=spec.slug,
                    baseline_version=0,
                    candidate_version=0,
                    baseline_score=0.0,
                    candidate_score=0.0,
                    delta=-1.0,
                    threshold=threshold,
                )

        results = list(await asyncio.gather(*[_check(s) for s in prompts]))
        passed_count = sum(1 for r in results if r.passed)
        failed_count = len(results) - passed_count
        passed = failed_count == 0
        env_suffix = f" ({environment})" if environment else ""
        summary = (
            f"All {passed_count} prompt{'s' if passed_count != 1 else ''} passed"
            f" regression check{env_suffix}."
            if passed
            else f"{failed_count} of {len(results)} prompt{'s' if len(results) != 1 else ''}"
            f" failed regression check{env_suffix}."
        )
        return TollgateResult(
            passed=passed,
            passed_count=passed_count,
            failed_count=failed_count,
            summary=summary,
            results=results,
            environment=environment,
        )

    async def check_pr_commit(
        self,
        prompt_slug: str,
        pr_number: int,
        test_cases: list[RegressionTestCase],
        *,
        model_id: str | None = None,
        eval_criteria: list[dict[str, str]] | None = None,
        threshold: float = -0.05,
    ) -> PRCommitResult:
        """Async equivalent of :meth:`LexioRegressionClient.check_pr_commit`."""
        candidate_label = f"pr-{pr_number}"
        base = await self.check_regression(
            prompt_slug,
            test_cases,
            candidate_label=candidate_label,
            model_id=model_id,
            eval_criteria=eval_criteria,
            threshold=threshold,
        )
        sign = "+" if base.delta >= 0 else ""
        icon = "✓" if base.passed else "✗"
        verdict = "PASS" if base.passed else "FAIL"
        status_line = (
            f"{icon} {verdict} {prompt_slug}: {sign}{base.delta * 100:.1f}%"
            f" vs stable (v{base.baseline_version})"
        )
        if not base.passed:
            status_line += f" — threshold: {threshold * 100:.1f}%"

        return PRCommitResult(
            passed=base.passed,
            prompt_slug=base.prompt_slug,
            baseline_version=base.baseline_version,
            candidate_version=base.candidate_version,
            baseline_score=base.baseline_score,
            candidate_score=base.candidate_score,
            delta=base.delta,
            threshold=base.threshold,
            results=base.results,
            pr_number=pr_number,
            candidate_label=candidate_label,
            status_line=status_line,
        )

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
