"""run_comparison job: completed_at is stamped on terminal status transitions."""
from __future__ import annotations

from datetime import datetime
from unittest.mock import MagicMock, patch

from app.jobs import run_comparison as rc


def _db(comparison: dict):
    db = MagicMock()
    chain = MagicMock()
    for m in ("schema", "from_", "select", "eq", "neq", "in_", "single", "update", "insert"):
        getattr(chain, m).return_value = chain
    chain.execute.return_value = MagicMock(data=comparison)
    db.schema.return_value = chain
    return db, chain


def _terminal_updates(chain):
    return [c.args[0] for c in chain.update.call_args_list if c.args[0].get("status") in ("complete", "failed")]


def _comparison(status="pending", model_ids=None):
    return {
        "id": "c1", "organisation_id": "o1", "model_ids": model_ids or [],
        "raw_prompt_text": "hi", "variable_values": {}, "prompt_version_id": None,
        "status": status, "eval_criteria": None,
    }


async def test_failed_final_status_sets_completed_at():
    db, chain = _db(_comparison())
    with patch.object(rc, "_supabase", return_value=db):
        out = await rc.run_comparison({}, "c1")
    assert out["status"] == "failed"
    (upd,) = _terminal_updates(chain)
    assert upd["status"] == "failed"
    datetime.fromisoformat(upd["completed_at"])


async def test_exception_path_sets_completed_at():
    db, chain = _db(_comparison())
    with patch.object(rc, "_supabase", return_value=db), \
         patch.object(rc, "_run_comparison_inner", side_effect=RuntimeError("boom")):
        out = await rc.run_comparison({}, "c1")
    assert out["status"] == "failed"
    (upd,) = _terminal_updates(chain)
    assert upd["status"] == "failed"
    datetime.fromisoformat(upd["completed_at"])


async def test_redelivery_of_terminal_comparison_is_noop():
    for status in ("complete", "failed"):
        db, chain = _db(_comparison(status=status))
        with patch.object(rc, "_supabase", return_value=db):
            out = await rc.run_comparison({}, "c1")
        assert out == {"comparison_id": "c1", "status": status}
        chain.update.assert_not_called()
