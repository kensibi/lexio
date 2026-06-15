from dataclasses import dataclass
import httpx


@dataclass
class JudgeResponse:
    output: str
    input_tokens: int
    output_tokens: int
    cost_usd: float


async def invoke_judge(
    base_url: str,
    model: str,
    system_prompt: str,
    user_prompt: str,
    api_key: str | None = None,
    max_tokens: int = 256,
    temperature: float = 0.0,
) -> JudgeResponse:
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    body = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "max_tokens": max_tokens,
        "temperature": temperature,
    }

    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await client.post(
            f"{base_url}/v1/chat/completions",
            json=body,
            headers=headers,
        )
        response.raise_for_status()
        data = response.json()

    output = data["choices"][0]["message"]["content"]
    usage = data.get("usage", {})
    input_tokens = usage.get("prompt_tokens", 0)
    output_tokens = usage.get("completion_tokens", 0)

    return JudgeResponse(
        output=output,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_usd=0.0,  # caller computes cost from model pricing
    )
