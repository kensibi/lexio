from pydantic import BaseModel


class EvalCriterion(BaseModel):
    name: str
    description: str | None = None
    weight: float = 1.0


class CriterionScore(BaseModel):
    name: str
    score: int  # 1-5
    max: int = 5
    reasoning: str


class ScoresPayload(BaseModel):
    criteria: list[CriterionScore]
    overall: float
    eval_model_id: str
    eval_latency_ms: int
    eval_cost_usd: float
    consensus_used: bool = False
