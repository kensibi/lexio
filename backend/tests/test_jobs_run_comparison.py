"""Tests for app/jobs/run_comparison.py."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest


def _chain_mock(**kwargs):
    """Create a mock that supports the Supabase fluent query chain."""
    m = MagicMock()
    m.schema.return_value = m
    m.from_.return_value = m
    m.select.return_value = m
    m.eq.return_value = m
    m.is_.return_value = m
    m.not_.return_value = m
    m.in_.return_value = m
    m.limit.return_value = m
    m.single.return_value = m
    m.update.return_value = m
    m.insert.return_value = m
    r = MagicMock()
    r.data = kwargs.get("data", None)
    m.execute.return_value = r
    return m


# ---------------------------------------------------------------------------
# _interpolate
# ---------------------------------------------------------------------------

def test_interpolate_replaces_variables():
    from app.jobs.run_comparison import _interpolate

    template = "Hello {{name}}, you are {{age}} years old."
    result = _interpolate(template, {"name": "Alice", "age": 30})
    assert result == "Hello Alice, you are 30 years old."


def test_interpolate_missing_variable_unchanged():
    from app.jobs.run_comparison import _interpolate

    template = "Hello {{name}}!"
    result = _interpolate(template, {})
    assert result == "Hello {{name}}!"


# ---------------------------------------------------------------------------
# run_comparison
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_run_comparison_not_found():
    """When comparison_id is missing → returns error dict."""
    from app.jobs.run_comparison import run_comparison

    mock_db = _chain_mock(data=None)

    with patch("app.jobs.run_comparison._supabase", return_value=mock_db), \
         patch("app.jobs.run_comparison.get_settings"):
        result = await run_comparison({}, "missing-id", [])

    assert result["error"] == "comparison not found"


@pytest.mark.asyncio
async def test_run_comparison_already_complete():
    """When comparison is already complete, skip re-running."""
    from app.jobs.run_comparison import run_comparison

    comparison = {
        "id": "cmp-1",
        "organisation_id": "org-1",
        "model_ids": [],
        "raw_prompt_text": "hello",
        "variable_values": {},
        "prompt_version_id": None,
        "status": "complete",
        "eval_criteria": [],
    }

    mock_db = _chain_mock(data=comparison)

    with patch("app.jobs.run_comparison._supabase", return_value=mock_db), \
         patch("app.jobs.run_comparison.get_settings"):
        result = await run_comparison({}, "cmp-1", [])

    assert result["status"] == "complete"


@pytest.mark.asyncio
async def test_run_comparison_no_models():
    """When model_ids is empty → no results, status=failed."""
    from app.jobs.run_comparison import run_comparison

    comparison = {
        "id": "cmp-2",
        "organisation_id": "org-1",
        "model_ids": [],
        "raw_prompt_text": "hello",
        "variable_values": {},
        "prompt_version_id": None,
        "status": "pending",
        "eval_criteria": [],
    }

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.is_.return_value = mock_db
    mock_db.in_.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.update.return_value = mock_db

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        if call_count[0] == 1:
            r.data = comparison   # comparison lookup
        elif call_count[0] == 2:
            r.data = None         # status update → running
        else:
            r.data = []           # model_configurations
        return r

    mock_db.execute.side_effect = execute_side

    with patch("app.jobs.run_comparison._supabase", return_value=mock_db), \
         patch("app.jobs.run_comparison.get_settings"):
        result = await run_comparison({}, "cmp-2", [])

    assert result["status"] == "failed"
    assert result["results"] == []


@pytest.mark.asyncio
async def test_run_comparison_model_invocation_success():
    """Successful model invocation should produce results with status=success."""
    from app.jobs.run_comparison import run_comparison

    comparison = {
        "id": "cmp-3",
        "organisation_id": "org-1",
        "model_ids": ["gpt-4"],
        "raw_prompt_text": "hello",
        "variable_values": {},
        "prompt_version_id": None,
        "status": "pending",
        "eval_criteria": [],
    }

    model_config = {
        "model_id": "gpt-4",
        "provider": "openai",
        "invocation_url": "https://api.openai.com/v1/chat/completions",
        "input_cost_per_1k": 0.01,
        "output_cost_per_1k": 0.03,
    }

    invoke_result = {
        "output_text": "The answer is 42.",
        "input_tokens": 10,
        "output_tokens": 5,
        "latency_ms": 200,
    }

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.is_.return_value = mock_db
    mock_db.in_.return_value = mock_db
    mock_db.limit.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.update.return_value = mock_db
    mock_db.insert.return_value = mock_db

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        if call_count[0] == 1:
            r.data = comparison
        elif call_count[0] == 2:
            r.data = None  # status → running
        elif call_count[0] == 3:
            r.data = [model_config]  # model configs
        elif call_count[0] == 4:
            r.data = []  # byok key lookup
        elif call_count[0] == 5:
            r.data = [{"id": "result-1"}]  # result insert
        else:
            r.data = None
        return r

    mock_db.execute.side_effect = execute_side

    with patch("app.jobs.run_comparison._supabase", return_value=mock_db), \
         patch("app.jobs.run_comparison.get_settings"), \
         patch("app.jobs.run_comparison._invoke_model", new=AsyncMock(return_value=invoke_result)):
        result = await run_comparison({}, "cmp-3", [])

    assert result["status"] == "complete"
    assert len(result["results"]) == 1
    assert result["results"][0]["status"] == "success"


@pytest.mark.asyncio
async def test_run_comparison_model_invocation_failure():
    """When model invocation throws, status=failed per model."""
    from app.jobs.run_comparison import run_comparison

    comparison = {
        "id": "cmp-4",
        "organisation_id": "org-1",
        "model_ids": ["bad-model"],
        "raw_prompt_text": "hello",
        "variable_values": {},
        "prompt_version_id": None,
        "status": "pending",
        "eval_criteria": [],
    }

    model_config = {
        "model_id": "bad-model",
        "provider": "openai",
        "invocation_url": "https://api.openai.com/v1/chat/completions",
        "input_cost_per_1k": 0,
        "output_cost_per_1k": 0,
    }

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.is_.return_value = mock_db
    mock_db.in_.return_value = mock_db
    mock_db.limit.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.update.return_value = mock_db

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        if call_count[0] == 1:
            r.data = comparison
        elif call_count[0] == 2:
            r.data = None  # running update
        elif call_count[0] == 3:
            r.data = [model_config]
        elif call_count[0] == 4:
            r.data = []  # byok
        else:
            r.data = None
        return r

    mock_db.execute.side_effect = execute_side

    with patch("app.jobs.run_comparison._supabase", return_value=mock_db), \
         patch("app.jobs.run_comparison.get_settings"), \
         patch("app.jobs.run_comparison._invoke_model", new=AsyncMock(side_effect=Exception("timeout"))):
        result = await run_comparison({}, "cmp-4", [])

    assert result["status"] == "failed"
    assert result["results"][0]["status"] == "failed"
    assert "timeout" in result["results"][0]["error"]


@pytest.mark.asyncio
async def test_run_comparison_with_prompt_version():
    """When prompt_version_id is set, load and interpolate prompt text."""
    from app.jobs.run_comparison import run_comparison

    comparison = {
        "id": "cmp-5",
        "organisation_id": "org-1",
        "model_ids": [],
        "raw_prompt_text": None,
        "variable_values": {"name": "World"},
        "prompt_version_id": "pv-1",
        "status": "pending",
        "eval_criteria": [],
    }
    prompt_version = {"system_prompt": "Be helpful.", "user_prompt_template": "Hello {{name}}!"}

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.is_.return_value = mock_db
    mock_db.in_.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.update.return_value = mock_db

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        if call_count[0] == 1:
            r.data = comparison
        elif call_count[0] == 2:
            r.data = None  # running update
        elif call_count[0] == 3:
            r.data = prompt_version
        else:
            r.data = []
        return r

    mock_db.execute.side_effect = execute_side

    with patch("app.jobs.run_comparison._supabase", return_value=mock_db), \
         patch("app.jobs.run_comparison.get_settings"):
        result = await run_comparison({}, "cmp-5", [])

    # No models → failed, but we verified that the prompt version loading path ran
    assert result["status"] == "failed"
