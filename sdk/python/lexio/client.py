from __future__ import annotations
import os
import re
import time
import json
import asyncio
import uuid
from typing import Any
from urllib.parse import quote

import httpx

from .cache import PromptCache
from .errors import (
    LexioAuthenticationError,
    LexioConflictError,
    LexioEntitlementError,
    LexioNetworkError,
    LexioPromptNotFoundError,
    LexioQuotaExceededError,
    LexioRateLimitError,
    LexioVariableInterpolationError,
)
from .models import (
    ComparisonResponse,
    EvalCriterion,
    EntitlementStatus,
    EvaluatorScore,
    PaginatedList,
    PromptEntry,
    PromotionEvent,
    PromotionResult,
    PromptMetadata,
    PromptResult,
    RunTestsConfig,
    TestResult,
    TestRunResult,
    VersionRef,
)
from .retry import with_retry, async_with_retry

DEFAULT_BASE_URL = "https://api.lexio.studio"
DEFAULT_CACHE_MAX_AGE = 300
DEFAULT_ENTITLEMENT_TTL = 60.0
DEFAULT_TIMEOUT = 30.0
SDK_VERSION = "1.1.0"


def _parse_entitlement(raw: dict[str, Any]) -> EntitlementStatus:
    return EntitlementStatus(
        plan=raw.get("plan", "free"),
        org_id=raw.get("org_id", ""),
        team_id=raw.get("team_id"),
        byok_enabled=raw.get("byok_enabled", False),
        remaining_tokens=raw.get("remaining_tokens", 0),
        reset_at=raw.get("reset_at", ""),
        concurrent_comparisons_allowed=raw.get("concurrent_comparisons_allowed", 1),
    )


def _parse_test_result(r: dict[str, Any]) -> TestResult:
    es = r.get("evaluator_score")
    return TestResult(
        prompt_slug=r.get("prompt_slug"),
        prompt_version_id=r.get("prompt_version_id", ""),
        prompt_tag=r.get("prompt_tag"),
        model_id=r["model_id"],
        output=r.get("output", ""),
        input_tokens=r.get("input_tokens", 0),
        output_tokens=r.get("output_tokens", 0),
        total_tokens=r.get("total_tokens", 0),
        estimated_cost_usd=float(r.get("estimated_cost_usd", 0)),
        latency_ms=r.get("latency_ms", 0),
        evaluator_score=EvaluatorScore(
            composite_score=float(es["composite_score"]),
            component_scores=es.get("component_scores", {}),
        ) if es else None,
        error_message=r.get("error_message"),
        invocation_source=r.get("invocation_source", "platform"),
    )


def _parse_run_result(raw: dict[str, Any]) -> TestRunResult:
    return TestRunResult(
        run_id=raw["run_id"],
        status=raw["status"],
        results=[_parse_test_result(r) for r in raw.get("results", [])],
    )


def _raise_for_response(res: httpx.Response, path: str) -> None:
    if res.status_code == 401:
        raise LexioAuthenticationError()
    if res.status_code == 402:
        data = res.json() if res.content else {}
        raise LexioQuotaExceededError(data.get("error", "Quota exceeded"), data)
    if res.status_code == 403:
        data = res.json() if res.content else {}
        raise LexioEntitlementError(data.get("error", "Forbidden"))
    if res.status_code == 409:
        data = res.json() if res.content else {}
        raise LexioConflictError(data.get("error", "conflict"), data.get("current_version"))
    if res.status_code == 404:
        raise LexioPromptNotFoundError(path)
    if res.status_code == 429:
        retry_after_ms = int(float(res.headers.get("retry-after", "0")) * 1000)
        raise LexioRateLimitError(retry_after_ms)
    if res.is_error:
        raise LexioNetworkError(f"Lexio API error {res.status_code}: {res.text[:500]}")


def _version_ref(raw: dict[str, Any]) -> VersionRef:
    return VersionRef(id=raw["id"], version_number=raw["version_number"])


def _parse_promotion(raw: dict[str, Any]) -> PromotionResult:
    return PromotionResult(
        prompt_id=raw["prompt_id"],
        slug=raw["slug"],
        action=raw["action"],
        changed=raw["changed"],
        already_live=raw["already_live"],
        dry_run=raw["dry_run"],
        from_version=_version_ref(raw["from"]) if raw.get("from") else None,
        to_version=_version_ref(raw["to"]),
        event_id=raw.get("event_id"),
        request_id=raw.get("request_id"),
    )


def _parse_promotion_event(raw: dict[str, Any]) -> PromotionEvent:
    return PromotionEvent(
        id=raw["id"],
        kind=raw["kind"],
        from_version=raw.get("from_version_number"),
        to_version=raw["to_version_number"],
        actor_type=raw["actor_type"],
        actor_id=raw.get("actor_id"),
        api_key_id=raw.get("api_key_id"),
        request_id=raw.get("request_id"),
        created_at=raw["created_at"],
    )


def _promotion_path(slug: str, action: str) -> str:
    return f"/sdk/prompts/{quote(slug, safe='')}/{action}"


def _promote_body(version: int, expect_current_version: int | None, dry_run: bool) -> dict[str, Any]:
    body: dict[str, Any] = {"version_number": version, "dry_run": dry_run}
    if expect_current_version is not None:
        body["expected_current_version"] = expect_current_version
    return body


def _rollback_body(to_version: int | None, expect_current_version: int | None, dry_run: bool) -> dict[str, Any]:
    body: dict[str, Any] = {"dry_run": dry_run}
    if to_version is not None:
        body["to_version"] = to_version
    if expect_current_version is not None:
        body["expected_current_version"] = expect_current_version
    return body


def _idempotency_headers(key: str | None) -> dict[str, str]:
    # One key per call, computed before the request so the SDK's own retries reuse it.
    return {"Idempotency-Key": key or str(uuid.uuid4())}


class LexioClient:
    """Synchronous Lexio SDK client."""

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str = DEFAULT_BASE_URL,
        cache: bool = False,
        cache_max_age: int = DEFAULT_CACHE_MAX_AGE,
        entitlement_ttl: float = DEFAULT_ENTITLEMENT_TTL,
        timeout: float = DEFAULT_TIMEOUT,
        byok_keys: dict[str, str] | None = None,
    ):
        key = api_key or os.environ.get("LEXIO_API_KEY")
        if not key:
            raise ValueError("LEXIO_API_KEY is required. Pass api_key or set the LEXIO_API_KEY env var.")
        self._api_key = key
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._cache: PromptCache | None = PromptCache(cache_max_age) if cache else None
        self._entitlement_ttl = entitlement_ttl
        self._cached_entitlement: EntitlementStatus | None = None
        self._entitlement_cached_at: float = 0.0
        self._byok_keys: dict[str, str] = byok_keys or {}
        self._http = httpx.Client(
            timeout=timeout,
            headers={
                "x-api-key": key,
                "Content-Type": "application/json",
                "X-Lexio-SDK-Version": SDK_VERSION,
            },
        )

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> "LexioClient":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()

    def _request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        params: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
    ) -> Any:
        def _do() -> Any:
            url = f"{self._base_url}{path}"
            try:
                res = self._http.request(method, url, json=body, params=params, headers=headers)
            except httpx.TimeoutException as e:
                raise LexioNetworkError(f"Request timed out: {e}") from e
            except httpx.RequestError as e:
                raise LexioNetworkError(str(e)) from e
            _raise_for_response(res, path)
            return res.json()

        return with_retry(_do)

    # ── Public methods ───────────────────────────────────────────────────────

    def check_entitlement(self, force: bool = False) -> EntitlementStatus:
        if (
            not force
            and self._cached_entitlement
            and (time.monotonic() - self._entitlement_cached_at) < self._entitlement_ttl
        ):
            return self._cached_entitlement
        raw = self._request("GET", "/sdk/quotas")
        result = _parse_entitlement(raw)
        self._cached_entitlement = result
        self._entitlement_cached_at = time.monotonic()
        return result

    def invalidate_entitlement(self) -> None:
        self._cached_entitlement = None
        self._entitlement_cached_at = 0.0

    def get_prompt(
        self,
        slug: str,
        *,
        tag: str | None = None,
        version: int | None = None,
        variables: dict[str, str] | None = None,
    ) -> PromptResult:
        if self._cache:
            cached = self._cache.get(slug, tag, version)
            if cached:
                if cached.is_stale:
                    # SWR: Trigger background revalidation (best-effort sync)
                    try:
                        self._fetch_and_cache_prompt(slug, tag=tag, version=version)
                    except Exception:
                        pass
                return self._interpolate_prompt(cached.value, variables)

        result = self._fetch_and_cache_prompt(slug, tag=tag, version=version)
        return self._interpolate_prompt(result, variables)

    def _fetch_and_cache_prompt(
        self,
        slug: str,
        *,
        tag: str | None = None,
        version: int | None = None,
    ) -> PromptResult:
        params: dict[str, str] = {"slug": slug}
        if tag:
            params["tag"] = tag
        if version is not None:
            params["version"] = str(version)

        raw = self._request("GET", "/sdk/prompts", params=params)

        result = PromptResult(
            slug=raw["slug"],
            version=raw["version_number"],
            tag=raw.get("label"),
            text=raw.get("template", ""),
            model_hints=[],
            cached_at=None,
            _variables_schema=raw.get("variable_schema", {}),
        )

        if self._cache:
            self._cache.set(slug, raw.get("label"), raw["version_number"], result)

        return result

    def _interpolate_prompt(self, prompt: PromptResult, variables: dict[str, str] | None) -> PromptResult:
        var_schema = prompt._variables_schema
        required = [k for k, v in var_schema.items() if isinstance(v, dict) and v.get("required")]
        missing = [k for k in required if not (variables or {}).get(k)]
        if missing:
            raise LexioVariableInterpolationError(missing)

        text = prompt.text
        for k, v in (variables or {}).items():
            text = text.replace("{{" + k + "}}", v)
        
        # Return a copy with interpolated text
        return PromptResult(
            slug=prompt.slug,
            version=prompt.version,
            tag=prompt.tag,
            text=text,
            model_hints=prompt.model_hints,
            cached_at=prompt.cached_at,
            _variables_schema=prompt._variables_schema
        )

    def run_tests(self, config: RunTestsConfig) -> TestRunResult:
        merged_byok = {**self._byok_keys, **(config.byok_keys or {})}
        body: dict[str, Any] = {
            "prompts": [
                {
                    "slug": p.slug,
                    "prompt_version_id": p.prompt_version_id,
                    "tag": p.tag,
                    "version": p.version,
                    "variables": p.variables,
                }
                for p in config.prompts
            ],
            "models": config.models,
            "evaluator": config.evaluator,
            "reference_answer": config.reference_answer,
            "async": config.async_mode,
            "idempotency_key": config.idempotency_key,
            "max_estimated_cost_usd": config.max_estimated_cost_usd,
        }
        if merged_byok:
            body["byok_keys"] = merged_byok
        raw = self._request("POST", "/sdk/tests", body=body)
        return _parse_run_result(raw)

    def get_result(self, run_id: str) -> TestRunResult:
        raw = self._request("GET", f"/sdk/comparisons/{run_id}/result")
        return _parse_run_result(raw)

    def wait_for_result(
        self,
        run_id: str,
        poll_interval: float = 2.0,
        timeout: float = 120.0,
    ) -> TestRunResult:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            result = self.get_result(run_id)
            if result.status in ("complete", "failed"):
                return result
            time.sleep(poll_interval)
        raise TimeoutError(f"wait_for_result timed out after {timeout}s for run {run_id}")

    def submit_comparison(
        self,
        prompt_version_id: str,
        variable_values: dict[str, str],
        model_ids: list[str],
        *,
        eval_criteria: list[EvalCriterion] | None = None,
    ) -> ComparisonResponse:
        body: dict[str, Any] = {
            "prompt_version_id": prompt_version_id,
            "variables": variable_values,
            "model_ids": model_ids,
        }
        if eval_criteria is not None:
            body["eval_criteria"] = eval_criteria
        raw = self._request("POST", "/sdk/comparisons", body=body)
        return ComparisonResponse(comparison_id=raw["comparison_id"], status=raw["status"])

    def list_prompts(
        self,
        *,
        tags: list[str] | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> PaginatedList:
        params: dict[str, str] = {"page": str(page), "page_size": str(page_size)}
        if tags:
            params["tags"] = ",".join(tags)
        raw = self._request("GET", "/sdk/prompts", params=params)

        prompts = []
        for p in raw.get("data", []):
            lv = p.get("latest_version")
            v_num = lv.get("version_number") if isinstance(lv, dict) else 0
            prompts.append(PromptMetadata(
                slug=p["slug"],
                latest_version=v_num,
                tags=p.get("tags", []),
                created_at=p["created_at"],
                updated_at=p.get("updated_at", p["created_at"]),
            ))
            
        return PaginatedList(
            data=prompts,
            total=raw.get("total", 0),
            page=raw.get("page", page),
            page_size=raw.get("page_size", page_size),
        )

    def list_comparisons(self, prompt_slug: str | None = None, limit: int = 20) -> list[Any]:
        params: dict[str, str] = {"limit": str(limit)}
        if prompt_slug:
            params["prompt_slug"] = prompt_slug
        raw = self._request("GET", "/sdk/comparisons", params=params)
        return raw.get("data", [])

    def get_quota_status(self) -> EntitlementStatus:
        return self.check_entitlement(force=True)

    # ── Promotion (needs an API key with the `promote` scope) ────────────────

    def promote(
        self,
        slug: str,
        *,
        version: int,
        expect_current_version: int | None = None,
        dry_run: bool = False,
        idempotency_key: str | None = None,
    ) -> PromotionResult:
        """Make ``version`` the live version of a prompt.

        Safe to retry: an idempotency key is generated per call (or pass your own) and reused by
        the SDK's own retries, so a repeated call never promotes twice. Pass
        ``expect_current_version`` from your pipeline to refuse the change if someone else
        changed what is live in the meantime (raises ``LexioConflictError``).
        """
        raw = self._request(
            "POST", _promotion_path(slug, "promote"),
            _promote_body(version, expect_current_version, dry_run),
            headers=_idempotency_headers(idempotency_key),
        )
        return _parse_promotion(raw)

    def rollback(
        self,
        slug: str,
        *,
        to_version: int | None = None,
        expect_current_version: int | None = None,
        dry_run: bool = False,
        idempotency_key: str | None = None,
    ) -> PromotionResult:
        """Go back to the previous live version (or ``to_version``).

        Raises ``LexioConflictError`` with code ``no_rollback_target`` when there is nothing to
        roll back to automatically.
        """
        raw = self._request(
            "POST", _promotion_path(slug, "rollback"),
            _rollback_body(to_version, expect_current_version, dry_run),
            headers=_idempotency_headers(idempotency_key),
        )
        return _parse_promotion(raw)

    def list_promotions(self, slug: str, *, limit: int | None = None) -> list[PromotionEvent]:
        """Who changed what is live, newest first."""
        params = {"limit": str(limit)} if limit is not None else None
        raw = self._request("GET", _promotion_path(slug, "promotions"), params=params)
        return [_parse_promotion_event(e) for e in raw.get("data", [])]


class AsyncLexioClient:
    """Async Lexio SDK client (asyncio)."""

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str = DEFAULT_BASE_URL,
        cache: bool = False,
        cache_max_age: int = DEFAULT_CACHE_MAX_AGE,
        entitlement_ttl: float = DEFAULT_ENTITLEMENT_TTL,
        timeout: float = DEFAULT_TIMEOUT,
        byok_keys: dict[str, str] | None = None,
    ):
        key = api_key or os.environ.get("LEXIO_API_KEY")
        if not key:
            raise ValueError("LEXIO_API_KEY is required.")
        self._api_key = key
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._cache: PromptCache | None = PromptCache(cache_max_age) if cache else None
        self._entitlement_ttl = entitlement_ttl
        self._cached_entitlement: EntitlementStatus | None = None
        self._entitlement_cached_at: float = 0.0
        self._byok_keys: dict[str, str] = byok_keys or {}
        self._pending_requests: dict[str, asyncio.Future] = {}
        self._http = httpx.AsyncClient(
            timeout=timeout,
            headers={
                "x-api-key": key,
                "Content-Type": "application/json",
                "X-Lexio-SDK-Version": SDK_VERSION,
            },
        )

    async def aclose(self) -> None:
        await self._http.aclose()

    async def __aenter__(self) -> "AsyncLexioClient":
        return self

    async def __aexit__(self, *_: Any) -> None:
        await self.aclose()

    async def _request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        params: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
    ) -> Any:
        # Deduplication key (headers included: two calls that differ only by Idempotency-Key are distinct)
        req_key = (
            f"{method}:{path}:{json.dumps(body, sort_keys=True)}:{json.dumps(params, sort_keys=True)}"
            f":{json.dumps(headers, sort_keys=True)}"
        )
        
        if req_key in self._pending_requests:
            return await self._pending_requests[req_key]
        
        fut = asyncio.get_running_loop().create_future()
        self._pending_requests[req_key] = fut

        async def _do() -> Any:
            url = f"{self._base_url}{path}"
            try:
                res = await self._http.request(method, url, json=body, params=params, headers=headers)
            except httpx.TimeoutException as e:
                raise LexioNetworkError(f"Request timed out: {e}") from e
            except httpx.RequestError as e:
                raise LexioNetworkError(str(e)) from e
            _raise_for_response(res, path)
            return res.json()

        try:
            result = await async_with_retry(_do)
            fut.set_result(result)
            return result
        except Exception as e:
            fut.set_exception(e)
            raise
        finally:
            del self._pending_requests[req_key]

    async def check_entitlement(self, force: bool = False) -> EntitlementStatus:
        if (
            not force
            and self._cached_entitlement
            and (time.monotonic() - self._entitlement_cached_at) < self._entitlement_ttl
        ):
            return self._cached_entitlement
        raw = await self._request("GET", "/sdk/quotas")
        result = _parse_entitlement(raw)
        self._cached_entitlement = result
        self._entitlement_cached_at = time.monotonic()
        return result

    def invalidate_entitlement(self) -> None:
        self._cached_entitlement = None
        self._entitlement_cached_at = 0.0

    async def get_prompt(
        self,
        slug: str,
        *,
        tag: str | None = None,
        version: int | None = None,
        variables: dict[str, str] | None = None,
    ) -> PromptResult:
        if self._cache:
            cached = self._cache.get(slug, tag, version)
            if cached:
                if cached.is_stale:
                    # SWR: Trigger background revalidation
                    asyncio.create_task(self._fetch_and_cache_prompt(slug, tag=tag, version=version))
                return self._interpolate_prompt(cached.value, variables)

        result = await self._fetch_and_cache_prompt(slug, tag=tag, version=version)
        return self._interpolate_prompt(result, variables)

    async def _fetch_and_cache_prompt(
        self,
        slug: str,
        *,
        tag: str | None = None,
        version: int | None = None,
    ) -> PromptResult:
        params: dict[str, str] = {"slug": slug}
        if tag:
            params["tag"] = tag
        if version is not None:
            params["version"] = str(version)

        raw = await self._request("GET", "/sdk/prompts", params=params)

        result = PromptResult(
            slug=raw["slug"],
            version=raw["version_number"],
            tag=raw.get("label"),
            text=raw.get("template", ""),
            model_hints=[],
            cached_at=None,
            _variables_schema=raw.get("variable_schema", {}),
        )

        if self._cache:
            self._cache.set(slug, raw.get("label"), raw["version_number"], result)

        return result

    def _interpolate_prompt(self, prompt: PromptResult, variables: dict[str, str] | None) -> PromptResult:
        var_schema = prompt._variables_schema
        required = [k for k, v in var_schema.items() if isinstance(v, dict) and v.get("required")]
        missing = [k for k in required if not (variables or {}).get(k)]
        if missing:
            raise LexioVariableInterpolationError(missing)

        text = prompt.text
        for k, v in (variables or {}).items():
            text = text.replace("{{" + k + "}}", v)
        
        return PromptResult(
            slug=prompt.slug,
            version=prompt.version,
            tag=prompt.tag,
            text=text,
            model_hints=prompt.model_hints,
            cached_at=prompt.cached_at,
            _variables_schema=prompt._variables_schema
        )

    async def run_tests(self, config: RunTestsConfig) -> TestRunResult:
        merged_byok = {**self._byok_keys, **(config.byok_keys or {})}
        body: dict[str, Any] = {
            "prompts": [
                {
                    "slug": p.slug,
                    "prompt_version_id": p.prompt_version_id,
                    "tag": p.tag,
                    "version": p.version,
                    "variables": p.variables,
                }
                for p in config.prompts
            ],
            "models": config.models,
            "evaluator": config.evaluator,
            "reference_answer": config.reference_answer,
            "async": config.async_mode,
            "idempotency_key": config.idempotency_key,
            "max_estimated_cost_usd": config.max_estimated_cost_usd,
        }
        if merged_byok:
            body["byok_keys"] = merged_byok
        raw = await self._request("POST", "/sdk/tests", body=body)
        return _parse_run_result(raw)

    async def get_result(self, run_id: str) -> TestRunResult:
        raw = await self._request("GET", f"/sdk/comparisons/{run_id}/result")
        return _parse_run_result(raw)

    async def wait_for_result(
        self,
        run_id: str,
        poll_interval: float = 2.0,
        timeout: float = 120.0,
    ) -> TestRunResult:
        import asyncio
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            result = await self.get_result(run_id)
            if result.status in ("complete", "failed"):
                return result
            await asyncio.sleep(poll_interval)
        raise TimeoutError(f"wait_for_result timed out after {timeout}s for run {run_id}")

    async def submit_comparison(
        self,
        prompt_version_id: str,
        variable_values: dict[str, str],
        model_ids: list[str],
        *,
        eval_criteria: list[EvalCriterion] | None = None,
    ) -> ComparisonResponse:
        body: dict[str, Any] = {
            "prompt_version_id": prompt_version_id,
            "variables": variable_values,
            "model_ids": model_ids,
        }
        if eval_criteria is not None:
            body["eval_criteria"] = eval_criteria
        raw = await self._request("POST", "/sdk/comparisons", body=body)
        return ComparisonResponse(comparison_id=raw["comparison_id"], status=raw["status"])

    async def list_prompts(
        self,
        *,
        tags: list[str] | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> PaginatedList:
        params: dict[str, str] = {"page": str(page), "page_size": str(page_size)}
        if tags:
            params["tags"] = ",".join(tags)
        raw = await self._request("GET", "/sdk/prompts", params=params)

        prompts = []
        for p in raw.get("data", []):
            lv = p.get("latest_version")
            v_num = lv.get("version_number") if isinstance(lv, dict) else 0
            prompts.append(PromptMetadata(
                slug=p["slug"],
                latest_version=v_num,
                tags=p.get("tags", []),
                created_at=p["created_at"],
                updated_at=p.get("updated_at", p["created_at"]),
            ))
            
        return PaginatedList(
            data=prompts,
            total=raw.get("total", 0),
            page=raw.get("page", page),
            page_size=raw.get("page_size", page_size),
        )

    async def list_comparisons(self, prompt_slug: str | None = None, limit: int = 20) -> list[Any]:
        params: dict[str, str] = {"limit": str(limit)}
        if prompt_slug:
            params["prompt_slug"] = prompt_slug
        raw = await self._request("GET", "/sdk/comparisons", params=params)
        return raw.get("data", [])

    async def get_quota_status(self) -> EntitlementStatus:
        return await self.check_entitlement(force=True)

    # ── Promotion (needs an API key with the `promote` scope) ────────────────

    async def promote(
        self,
        slug: str,
        *,
        version: int,
        expect_current_version: int | None = None,
        dry_run: bool = False,
        idempotency_key: str | None = None,
    ) -> PromotionResult:
        """Async version of ``LexioClient.promote``."""
        raw = await self._request(
            "POST", _promotion_path(slug, "promote"),
            _promote_body(version, expect_current_version, dry_run),
            headers=_idempotency_headers(idempotency_key),
        )
        return _parse_promotion(raw)

    async def rollback(
        self,
        slug: str,
        *,
        to_version: int | None = None,
        expect_current_version: int | None = None,
        dry_run: bool = False,
        idempotency_key: str | None = None,
    ) -> PromotionResult:
        """Async version of ``LexioClient.rollback``."""
        raw = await self._request(
            "POST", _promotion_path(slug, "rollback"),
            _rollback_body(to_version, expect_current_version, dry_run),
            headers=_idempotency_headers(idempotency_key),
        )
        return _parse_promotion(raw)

    async def list_promotions(self, slug: str, *, limit: int | None = None) -> list[PromotionEvent]:
        """Async version of ``LexioClient.list_promotions``."""
        params = {"limit": str(limit)} if limit is not None else None
        raw = await self._request("GET", _promotion_path(slug, "promotions"), params=params)
        return [_parse_promotion_event(e) for e in raw.get("data", [])]
