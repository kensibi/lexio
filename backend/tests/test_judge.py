import pytest
import httpx
from pytest_httpx import HTTPXMock

from app.evaluator.judge import invoke_judge, JudgeResponse


@pytest.mark.asyncio
async def test_invoke_judge_success(httpx_mock: HTTPXMock):
    httpx_mock.add_response(
        json={
            "choices": [{"message": {"content": '{"score":4,"max":5,"reasoning":"good"}'}}],
            "usage": {"prompt_tokens": 50, "completion_tokens": 20},
        }
    )

    result = await invoke_judge(
        base_url="http://localhost:11434",
        model="phi3.5",
        system_prompt="You are an evaluator.",
        user_prompt="Score this output.",
        api_key="test-key",
    )

    assert result.output == '{"score":4,"max":5,"reasoning":"good"}'
    assert result.input_tokens == 50
    assert result.output_tokens == 20


@pytest.mark.asyncio
async def test_invoke_judge_no_api_key(httpx_mock: HTTPXMock):
    httpx_mock.add_response(
        json={
            "choices": [{"message": {"content": "ok"}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5},
        }
    )

    result = await invoke_judge(
        base_url="http://localhost:11434",
        model="phi3.5",
        system_prompt="sys",
        user_prompt="user",
    )
    assert result.output == "ok"


@pytest.mark.asyncio
async def test_invoke_judge_http_error(httpx_mock: HTTPXMock):
    httpx_mock.add_response(status_code=500)

    with pytest.raises(httpx.HTTPStatusError):
        await invoke_judge(
            base_url="http://localhost:11434",
            model="phi3.5",
            system_prompt="sys",
            user_prompt="user",
        )
