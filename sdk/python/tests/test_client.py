"""Tests for LexioClient (sync) and AsyncLexioClient (async)."""
from __future__ import annotations

import json
import os
import pytest
import respx
import httpx

from lexio.client import LexioClient, AsyncLexioClient
from lexio.errors import (
    LexioAuthenticationError,
    LexioNetworkError,
    LexioPromptNotFoundError,
    LexioVariableInterpolationError,
)
from lexio.models import ComparisonResponse, EntitlementStatus, PaginatedList, PromptResult

BASE = "https://api.lexio.studio"

PROMPT_RESPONSE = {
    "prompt_id": "p1",
    "slug": "welcome",
    "version_number": 1,
    "label": "stable",
    "template": "Hello {{name}}!",
    "variable_schema": {"name": {"type": "string", "required": True}},
}

LIST_PROMPTS_RESPONSE = {
    "data": [
        {
            "slug": "welcome",
            "latest_version": {"version_number": 1},
            "tags": ["onboarding"],
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z",
        }
    ],
    "total": 1,
    "page": 1,
    "page_size": 20,
}

LIST_COMPARISONS_RESPONSE = {
    "data": [
        {
            "id": "cmp_1",
            "prompt_version_id": "v1",
            "status": "complete",
            "model_ids": ["gpt-4o"],
            "created_at": "2026-01-01T00:00:00Z",
        }
    ]
}

QUOTA_RESPONSE = {
    "plan": "pro",
    "org_id": "org_1",
    "team_id": None,
    "byok_enabled": False,
    "remaining_tokens": 4900000,
    "reset_at": "2026-07-01T00:00:00Z",
    "concurrent_comparisons_allowed": 5,
}

COMPARISON_RESPONSE = {"comparison_id": "cmp_abc", "status": "pending"}


# ---------------------------------------------------------------------------
# LexioClient (sync)
# ---------------------------------------------------------------------------


class TestLexioClientConstructor:
    def test_raises_without_api_key(self, monkeypatch):
        monkeypatch.delenv("LEXIO_API_KEY", raising=False)
        with pytest.raises(ValueError):
            LexioClient()

    def test_uses_env_var(self, monkeypatch):
        monkeypatch.setenv("LEXIO_API_KEY", "lx_env")
        client = LexioClient()
        assert client._api_key == "lx_env"
        client.close()

    def test_explicit_key_overrides_env(self, monkeypatch):
        monkeypatch.setenv("LEXIO_API_KEY", "lx_env")
        client = LexioClient(api_key="lx_explicit")
        assert client._api_key == "lx_explicit"
        client.close()


class TestLexioClientGetPrompt:
    @respx.mock
    def test_returns_prompt_result(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=PROMPT_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        result = client.get_prompt("welcome", variables={"name": "Alice"})
        assert isinstance(result, PromptResult)
        assert result.text == "Hello Alice!"
        assert result.slug == "welcome"
        assert result.version == 1
        assert result.tag == "stable"
        client.close()

    @respx.mock
    def test_sends_api_key_header(self):
        route = respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=PROMPT_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        client.get_prompt("welcome", variables={"name": "Alice"})
        assert route.calls[0].request.headers["x-api-key"] == "lx_test"
        client.close()

    @respx.mock
    def test_raises_not_found_on_404(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(404)
        )
        client = LexioClient(api_key="lx_test")
        with pytest.raises(LexioPromptNotFoundError):
            client.get_prompt("missing")
        client.close()

    @respx.mock
    def test_raises_auth_error_on_401(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(401)
        )
        client = LexioClient(api_key="lx_bad")
        with pytest.raises(LexioAuthenticationError):
            client.get_prompt("welcome")
        client.close()

    @respx.mock
    def test_raises_interpolation_error_on_missing_variable(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=PROMPT_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        with pytest.raises(LexioVariableInterpolationError):
            client.get_prompt("welcome")  # missing required 'name'
        client.close()

    @respx.mock
    def test_raises_network_error_on_500(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(500, text="Internal Server Error")
        )
        client = LexioClient(api_key="lx_test")
        with pytest.raises(LexioNetworkError):
            client.get_prompt("welcome")
        client.close()


class TestLexioClientListPrompts:
    @respx.mock
    def test_returns_paginated_list(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=LIST_PROMPTS_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        result = client.list_prompts()
        assert isinstance(result, PaginatedList)
        assert result.total == 1
        assert len(result.data) == 1
        assert result.data[0].slug == "welcome"
        assert result.data[0].latest_version == 1
        assert result.data[0].tags == ["onboarding"]
        client.close()

    @respx.mock
    def test_passes_tags_as_comma_joined_query_param(self):
        route = respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=LIST_PROMPTS_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        client.list_prompts(tags=["onboarding", "beta"])
        request = route.calls[0].request
        assert "tags=onboarding%2Cbeta" in str(request.url) or "tags=onboarding,beta" in str(request.url)
        client.close()


class TestLexioClientListComparisons:
    @respx.mock
    def test_returns_list(self):
        respx.get(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(200, json=LIST_COMPARISONS_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        result = client.list_comparisons()
        assert isinstance(result, list)
        assert result[0]["id"] == "cmp_1"
        client.close()

    @respx.mock
    def test_passes_prompt_slug_query_param(self):
        route = respx.get(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(200, json=LIST_COMPARISONS_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        client.list_comparisons(prompt_slug="welcome")
        request = route.calls[0].request
        assert "prompt_slug=welcome" in str(request.url)
        client.close()


class TestLexioClientGetQuotaStatus:
    @respx.mock
    def test_returns_entitlement_status(self):
        respx.get(f"{BASE}/sdk/quotas").mock(
            return_value=httpx.Response(200, json=QUOTA_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        result = client.get_quota_status()
        assert isinstance(result, EntitlementStatus)
        assert result.plan == "pro"
        assert result.org_id == "org_1"
        assert result.team_id is None
        assert result.byok_enabled is False
        assert result.remaining_tokens == 4900000
        assert result.reset_at == "2026-07-01T00:00:00Z"
        assert result.concurrent_comparisons_allowed == 5
        client.close()


class TestLexioClientSubmitComparison:
    @respx.mock
    def test_returns_comparison_response(self):
        respx.post(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(202, json=COMPARISON_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        result = client.submit_comparison(
            prompt_version_id="v1",
            variable_values={"name": "Alice"},
            model_ids=["gpt-4o"],
        )
        assert isinstance(result, ComparisonResponse)
        assert result.comparison_id == "cmp_abc"
        assert result.status == "pending"
        client.close()


# ---------------------------------------------------------------------------
# AsyncLexioClient (async)
# ---------------------------------------------------------------------------


class TestAsyncLexioClientConstructor:
    def test_raises_without_api_key(self, monkeypatch):
        monkeypatch.delenv("LEXIO_API_KEY", raising=False)
        with pytest.raises(ValueError):
            AsyncLexioClient()

    def test_uses_env_var(self, monkeypatch):
        monkeypatch.setenv("LEXIO_API_KEY", "lx_env")
        client = AsyncLexioClient()
        assert client._api_key == "lx_env"

    def test_explicit_key_overrides_env(self, monkeypatch):
        monkeypatch.setenv("LEXIO_API_KEY", "lx_env")
        client = AsyncLexioClient(api_key="lx_explicit")
        assert client._api_key == "lx_explicit"


class TestAsyncLexioClientGetPrompt:
    @respx.mock
    async def test_returns_prompt_result(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=PROMPT_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            result = await client.get_prompt("welcome", variables={"name": "Alice"})
        assert isinstance(result, PromptResult)
        assert result.text == "Hello Alice!"
        assert result.slug == "welcome"
        assert result.version == 1
        assert result.tag == "stable"

    @respx.mock
    async def test_sends_api_key_header(self):
        route = respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=PROMPT_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            await client.get_prompt("welcome", variables={"name": "Alice"})
        assert route.calls[0].request.headers["x-api-key"] == "lx_test"

    @respx.mock
    async def test_raises_not_found_on_404(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(404)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            with pytest.raises(LexioPromptNotFoundError):
                await client.get_prompt("missing")

    @respx.mock
    async def test_raises_auth_error_on_401(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(401)
        )
        async with AsyncLexioClient(api_key="lx_bad") as client:
            with pytest.raises(LexioAuthenticationError):
                await client.get_prompt("welcome")

    @respx.mock
    async def test_raises_interpolation_error_on_missing_variable(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=PROMPT_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            with pytest.raises(LexioVariableInterpolationError):
                await client.get_prompt("welcome")  # missing required 'name'

    @respx.mock
    async def test_raises_network_error_on_500(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(500, text="Internal Server Error")
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            with pytest.raises(LexioNetworkError):
                await client.get_prompt("welcome")


class TestAsyncLexioClientListPrompts:
    @respx.mock
    async def test_returns_paginated_list(self):
        respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=LIST_PROMPTS_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            result = await client.list_prompts()
        assert isinstance(result, PaginatedList)
        assert result.total == 1
        assert len(result.data) == 1
        assert result.data[0].slug == "welcome"
        assert result.data[0].latest_version == 1

    @respx.mock
    async def test_passes_tags_as_comma_joined_query_param(self):
        route = respx.get(f"{BASE}/sdk/prompts").mock(
            return_value=httpx.Response(200, json=LIST_PROMPTS_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            await client.list_prompts(tags=["onboarding", "beta"])
        request = route.calls[0].request
        assert "tags=onboarding%2Cbeta" in str(request.url) or "tags=onboarding,beta" in str(request.url)


class TestAsyncLexioClientListComparisons:
    @respx.mock
    async def test_returns_list(self):
        respx.get(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(200, json=LIST_COMPARISONS_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            result = await client.list_comparisons()
        assert isinstance(result, list)
        assert result[0]["id"] == "cmp_1"

    @respx.mock
    async def test_passes_prompt_slug_query_param(self):
        route = respx.get(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(200, json=LIST_COMPARISONS_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            await client.list_comparisons(prompt_slug="welcome")
        request = route.calls[0].request
        assert "prompt_slug=welcome" in str(request.url)


class TestAsyncLexioClientGetQuotaStatus:
    @respx.mock
    async def test_returns_entitlement_status(self):
        respx.get(f"{BASE}/sdk/quotas").mock(
            return_value=httpx.Response(200, json=QUOTA_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            result = await client.get_quota_status()
        assert isinstance(result, EntitlementStatus)
        assert result.plan == "pro"
        assert result.org_id == "org_1"
        assert result.remaining_tokens == 4900000
        assert result.concurrent_comparisons_allowed == 5


class TestAsyncLexioClientSubmitComparison:
    @respx.mock
    async def test_returns_comparison_response(self):
        respx.post(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(202, json=COMPARISON_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            result = await client.submit_comparison(
                prompt_version_id="v1",
                variable_values={"name": "Alice"},
                model_ids=["gpt-4o"],
            )
        assert isinstance(result, ComparisonResponse)
        assert result.comparison_id == "cmp_abc"
        assert result.status == "pending"


# ---------------------------------------------------------------------------
# submit_comparison eval_criteria
# ---------------------------------------------------------------------------

CRITERIA = [{"name": "accuracy", "description": "Correct?", "weight": 2.0}, {"name": "tone"}]


class TestSubmitComparisonEvalCriteria:
    @respx.mock
    def test_sync_includes_eval_criteria(self):
        route = respx.post(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(202, json=COMPARISON_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        client.submit_comparison("v1", {"name": "A"}, ["gpt-4o"], eval_criteria=CRITERIA)
        client.close()
        assert json.loads(route.calls.last.request.content)["eval_criteria"] == CRITERIA

    @respx.mock
    def test_sync_omits_eval_criteria(self):
        route = respx.post(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(202, json=COMPARISON_RESPONSE)
        )
        client = LexioClient(api_key="lx_test")
        client.submit_comparison("v1", {"name": "A"}, ["gpt-4o"])
        client.close()
        assert "eval_criteria" not in json.loads(route.calls.last.request.content)

    @respx.mock
    @pytest.mark.asyncio
    async def test_async_includes_eval_criteria(self):
        route = respx.post(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(202, json=COMPARISON_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            await client.submit_comparison("v1", {"name": "A"}, ["gpt-4o"], eval_criteria=CRITERIA)
        assert json.loads(route.calls.last.request.content)["eval_criteria"] == CRITERIA

    @respx.mock
    @pytest.mark.asyncio
    async def test_async_omits_eval_criteria(self):
        route = respx.post(f"{BASE}/sdk/comparisons").mock(
            return_value=httpx.Response(202, json=COMPARISON_RESPONSE)
        )
        async with AsyncLexioClient(api_key="lx_test") as client:
            await client.submit_comparison("v1", {"name": "A"}, ["gpt-4o"])
        assert "eval_criteria" not in json.loads(route.calls.last.request.content)
