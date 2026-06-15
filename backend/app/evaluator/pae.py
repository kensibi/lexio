import asyncio
import time
from dataclasses import dataclass, field

from app.models.eval import EvalCriterion, CriterionScore
from app.evaluator.criteria import CRITERION_SYSTEM_PROMPT, build_criterion_prompt, parse_criterion_score
from app.evaluator.judge import invoke_judge, JudgeResponse


@dataclass
class PAEResult:
    scores: list[CriterionScore]
    input_tokens: int
    output_tokens: int
    cost_usd: float
    latency_ms: int


async def run_pae(
    criteria: list[EvalCriterion],
    judge_base_url: str,
    judge_model: str,
    user_prompt: str,
    output_text: str,
    judge_system_prompt: str = CRITERION_SYSTEM_PROMPT,
    api_key: str | None = None,
    reference_answer: str | None = None,
) -> PAEResult:
    start = time.time()

    async def _score_criterion(criterion: EvalCriterion) -> tuple[CriterionScore, JudgeResponse]:
        prompt = build_criterion_prompt(criterion, user_prompt, output_text, reference_answer)
        resp = await invoke_judge(
            base_url=judge_base_url,
            model=judge_model,
            system_prompt=judge_system_prompt,
            user_prompt=prompt,
            api_key=api_key,
        )
        score = parse_criterion_score(resp.output, criterion.name)
        return score, resp

    results = await asyncio.gather(*[_score_criterion(c) for c in criteria])

    scores = [r[0] for r in results]
    total_input = sum(r[1].input_tokens for r in results)
    total_output = sum(r[1].output_tokens for r in results)
    total_cost = sum(r[1].cost_usd for r in results)
    latency_ms = int((time.time() - start) * 1000)

    return PAEResult(
        scores=scores,
        input_tokens=total_input,
        output_tokens=total_output,
        cost_usd=total_cost,
        latency_ms=latency_ms,
    )
