from app.models.common import ErrorResponse, PaginatedResponse
from app.models.eval import EvalCriterion, CriterionScore, ScoresPayload
from app.models.auth import UserContext, ApiKeyContext


def test_error_response():
    e = ErrorResponse(error="oops")
    assert e.error == "oops"
    assert e.detail is None


def test_error_response_with_detail():
    e = ErrorResponse(error="oops", detail="something went wrong")
    assert e.detail == "something went wrong"


def test_paginated_response():
    r = PaginatedResponse[str](data=["a", "b"], total=10, page=1, page_size=2)
    assert r.total == 10
    assert len(r.data) == 2


def test_eval_criterion_defaults():
    c = EvalCriterion(name="Clarity")
    assert c.weight == 1.0
    assert c.description is None


def test_criterion_score():
    s = CriterionScore(name="X", score=4, reasoning="good")
    assert s.max == 5


def test_scores_payload():
    p = ScoresPayload(
        criteria=[CriterionScore(name="X", score=4, reasoning="ok")],
        overall=4.0,
        eval_model_id="test-model",
        eval_latency_ms=100,
        eval_cost_usd=0.001,
    )
    assert p.consensus_used is False


def test_user_context():
    u = UserContext(user_id="u1", org_id="o1", role="admin", jwt_token="tok")
    assert u.role == "admin"


def test_api_key_context():
    a = ApiKeyContext(org_id="o1", api_key_id="k1", scopes=["read"])
    assert "read" in a.scopes
