import pytest
from unittest.mock import AsyncMock, patch

from app.models.eval import EvalCriterion, CriterionScore
from app.evaluator.criteria import build_criterion_prompt, parse_criterion_score
from app.evaluator.judge import JudgeResponse
from app.evaluator.pae import run_pae


def test_build_criterion_prompt_basic():
    criterion = EvalCriterion(name="Clarity")
    prompt = build_criterion_prompt(criterion, "What is 2+2?", "The answer is 4.")
    assert "Clarity" in prompt
    assert "The answer is 4." in prompt


def test_build_criterion_prompt_with_reference():
    criterion = EvalCriterion(name="Accuracy", description="Is it correct?")
    prompt = build_criterion_prompt(
        criterion, "What is 2+2?", "The answer is 4.", reference_answer="4"
    )
    assert "Reference answer" in prompt
    assert "4" in prompt
    assert "Accuracy" in prompt
    assert "Is it correct?" in prompt


def test_parse_criterion_score_valid_json():
    raw = '{"score":4,"max":5,"reasoning":"good"}'
    score = parse_criterion_score(raw, "Clarity")
    assert score.name == "Clarity"
    assert score.score == 4
    assert score.max == 5
    assert score.reasoning == "good"


def test_parse_criterion_score_embedded_json():
    raw = 'Some reasoning text here. {"score":3,"max":5,"reasoning":"average"}'
    score = parse_criterion_score(raw, "Relevance")
    assert score.score == 3
    assert score.reasoning == "average"


def test_parse_criterion_score_parse_failure():
    raw = "No JSON here at all"
    score = parse_criterion_score(raw, "Accuracy")
    assert score.score == 3
    assert score.reasoning == "parse_failed"


@pytest.mark.asyncio
async def test_run_pae_parallel():
    criteria = [
        EvalCriterion(name="Clarity"),
        EvalCriterion(name="Accuracy"),
    ]

    fake_response = JudgeResponse(
        output='{"score":4,"max":5,"reasoning":"looks good"}',
        input_tokens=10,
        output_tokens=20,
        cost_usd=0.0,
    )

    with patch("app.evaluator.pae.invoke_judge", new=AsyncMock(return_value=fake_response)) as mock_judge:
        result = await run_pae(
            criteria=criteria,
            judge_base_url="http://localhost:11434",
            judge_model="phi3.5",
            user_prompt="What is 2+2?",
            output_text="4",
        )

    assert mock_judge.call_count == 2
    assert len(result.scores) == 2
    assert result.input_tokens == 20
    assert result.output_tokens == 40
