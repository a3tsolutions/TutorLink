"""REAL PostgreSQL tests for the active-admin rule of fn_require_admin() (migration 001_admin_authorization_active_status).

Same safety model as the rest of tests/integration (see conftest.py): they run only when the dedicated test variables are
set, against a brand-new tutorlink_test_<random> database, as the non-superuser application role, with all triggers enabled.
Fixtures are seeded with triggers disabled by the Seeder; every statement under test runs on the application connection.

A trigger error and a CHECK-constraint error share SQLSTATE 23514 (psycopg.errors.CheckViolation). They are told apart
by `diag.constraint_name`: None for an error raised by the trigger, the constraint's name for a CHECK failure.
"""
from __future__ import annotations

import json
from collections.abc import Iterator

import psycopg
import pytest
from psycopg import errors as pgerr

from app.core.errors import sqlstate_response

NONEXISTENT_ID = 999_999_999
NOT_ACTIVE_ADMIN = "is not an active admin"
ADMIN_REQUIRED = "An active admin is required"
REVIEW_STATE_CHECK = "chk_verification_review_state"

BAD_ACTORS = ["suspended_admin", "parent", "tutor", "nonexistent"]
DECISIONS = ["approved", "rejected"]


@pytest.fixture
def app(pg: dict[str, str]) -> Iterator[psycopg.Connection]:
    """One autocommit connection as the application role, like the pool hands them out."""
    with psycopg.connect(pg["app"], autocommit=True) as conn:
        yield conn


def actor_id(db, kind: str) -> int:
    if kind == "suspended_admin":
        return db.user("admin", status="suspended")
    if kind == "nonexistent":
        return NONEXISTENT_ID
    return db.user(kind)  # "parent" or "tutor": a real, active user who is not an admin


def trigger_error(exc: pytest.ExceptionInfo, fragment: str) -> None:
    """The error came from fn_require_admin() itself (no constraint name) and carries the expected message."""
    assert exc.value.diag.constraint_name is None
    assert fragment in (exc.value.diag.message_primary or "")


# ------------------------------------------------------------------------------------------ profile moderation

def test_active_admin_can_record_a_profile_moderation(app, db) -> None:
    tutor, admin = db.tutor("pending_review"), db.user("admin")
    app.execute(
        "INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (%s, %s, 'approved')",
        (tutor, admin),
    )
    assert db.profile_decisions(tutor) == ["approved"]


@pytest.mark.parametrize("kind", BAD_ACTORS)
def test_profile_moderation_refuses_inactive_non_admin_and_unknown_users(app, db, kind) -> None:
    tutor, actor = db.tutor("pending_review"), actor_id(db, kind)
    with pytest.raises(pgerr.CheckViolation) as exc:
        app.execute(
            "INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (%s, %s, 'approved')",
            (tutor, actor),
        )
    trigger_error(exc, NOT_ACTIVE_ADMIN)
    assert db.profile_decisions(tutor) == []


def test_profile_moderation_refuses_a_missing_admin_id_in_the_trigger(app, db) -> None:
    tutor = db.tutor("pending_review")
    with pytest.raises(pgerr.CheckViolation) as exc:  # not NotNullViolation (23502): the trigger answers first
        app.execute(
            "INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (%s, NULL, 'approved')",
            (tutor,),
        )
    trigger_error(exc, ADMIN_REQUIRED)
    assert db.profile_decisions(tutor) == []


# ------------------------------------------------------------------------------------------ review moderation

def test_active_admin_can_record_a_review_moderation(app, db) -> None:
    review, admin = db.review("visible"), db.user("admin")
    app.execute(
        "INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (%s, %s, 'hide', 'Abusive')",
        (review, admin),
    )
    assert db.review_decisions(review) == ["hide"]


@pytest.mark.parametrize("kind", BAD_ACTORS)
def test_review_moderation_refuses_inactive_non_admin_and_unknown_users(app, db, kind) -> None:
    review, actor = db.review("visible"), actor_id(db, kind)
    with pytest.raises(pgerr.CheckViolation) as exc:
        app.execute(
            "INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (%s, %s, 'hide', 'Abusive')",
            (review, actor),
        )
    trigger_error(exc, NOT_ACTIVE_ADMIN)
    assert db.review_decisions(review) == []
    assert db.scalar("SELECT moderation_status FROM reviews WHERE review_id = %s", (review,)) == "visible"


def test_review_moderation_refuses_a_missing_admin_id_in_the_trigger(app, db) -> None:
    review = db.review("visible")
    with pytest.raises(pgerr.CheckViolation) as exc:
        app.execute(
            "INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (%s, NULL, 'hide', 'Abusive')",
            (review,),
        )
    trigger_error(exc, ADMIN_REQUIRED)
    assert db.review_decisions(review) == []


# ------------------------------------------------------------------------------------------ verification: pending

def test_a_pending_verification_needs_no_reviewer(app, db) -> None:
    tutor = db.tutor("draft")
    doc = app.execute(
        "INSERT INTO verification_records (tutor_id, verification_type, document_reference) VALUES (%s, 'identity', 'ref') "
        "RETURNING verification_id",
        (tutor,),
    ).fetchone()[0]
    row = db.conn.execute(
        "SELECT status, reviewed_by_admin_id, reviewed_at FROM verification_records WHERE verification_id = %s", (doc,)
    ).fetchone()
    assert row == ("pending", None, None)
    # An UPDATE that names reviewed_by_admin_id (the trigger fires) but leaves it NULL on a pending row is still allowed.
    app.execute("UPDATE verification_records SET reviewed_by_admin_id = NULL WHERE verification_id = %s", (doc,))


# ------------------------------------------------------------------------------------------ verification: NULL reviewer
# These two tests are kept apart on purpose: one proves the TRIGGER refuses, the other proves the CHECK constraint does.

@pytest.mark.parametrize("status", DECISIONS)
def test_insert_of_a_decided_record_with_a_null_reviewer_is_refused_by_the_trigger(app, db, status) -> None:
    tutor = db.tutor("draft")
    with pytest.raises(pgerr.CheckViolation) as exc:
        app.execute(
            "INSERT INTO verification_records (tutor_id, verification_type, status, reviewed_at, document_reference) "
            "VALUES (%s, 'identity', %s, now(), 'ref')",
            (tutor, status),
        )
    trigger_error(exc, ADMIN_REQUIRED)
    assert db.scalar("SELECT count(*) FROM verification_records WHERE tutor_id = %s", (tutor,)) == 0


@pytest.mark.parametrize("status", DECISIONS)
def test_status_only_update_with_a_null_reviewer_is_refused_by_the_check_constraint(app, db, status) -> None:
    doc = db.verification(db.tutor("draft"), "identity", "pending")
    # reviewed_by_admin_id is not in the SET list, so trg_verification_admin does not fire: the CHECK must stop it.
    with pytest.raises(pgerr.CheckViolation) as exc:
        app.execute("UPDATE verification_records SET status = %s WHERE verification_id = %s", (status, doc))
    assert exc.value.diag.constraint_name == REVIEW_STATE_CHECK
    assert db.scalar("SELECT status FROM verification_records WHERE verification_id = %s", (doc,)) == "pending"


# ------------------------------------------------------------------------------------------ verification: decisions

@pytest.mark.parametrize("status", DECISIONS)
def test_active_admin_can_approve_or_reject_a_verification(app, db, status) -> None:
    doc, admin = db.verification(db.tutor("draft"), "identity", "pending"), db.user("admin")
    app.execute(
        "UPDATE verification_records SET status = %s, reviewed_by_admin_id = %s, reviewed_at = now() "
        "WHERE verification_id = %s AND status = 'pending'",
        (status, admin, doc),
    )
    assert db.conn.execute(
        "SELECT status, reviewed_by_admin_id FROM verification_records WHERE verification_id = %s", (doc,)
    ).fetchone() == (status, admin)


@pytest.mark.parametrize("status", DECISIONS)
@pytest.mark.parametrize("kind", BAD_ACTORS)
def test_inactive_admin_or_non_admin_cannot_decide_a_verification(app, db, kind, status) -> None:
    doc, actor = db.verification(db.tutor("draft"), "identity", "pending"), actor_id(db, kind)
    with pytest.raises(pgerr.CheckViolation) as exc:
        app.execute(
            "UPDATE verification_records SET status = %s, reviewed_by_admin_id = %s, reviewed_at = now() "
            "WHERE verification_id = %s AND status = 'pending'",
            (status, actor, doc),
        )
    trigger_error(exc, NOT_ACTIVE_ADMIN)
    assert db.conn.execute(
        "SELECT status, reviewed_by_admin_id FROM verification_records WHERE verification_id = %s", (doc,)
    ).fetchone() == ("pending", None)


def test_decided_verifications_stay_immutable_and_undeletable(app, db) -> None:
    doc, admin = db.verification(db.tutor("draft"), "identity", "pending"), db.user("admin")
    app.execute(
        "UPDATE verification_records SET status = 'approved', reviewed_by_admin_id = %s, reviewed_at = now() "
        "WHERE verification_id = %s",
        (admin, doc),
    )
    for statement in (
        "UPDATE verification_records SET document_reference = 'changed' WHERE verification_id = %s",
        "UPDATE verification_records SET status = 'pending', reviewed_by_admin_id = NULL, reviewed_at = NULL WHERE verification_id = %s",
        "DELETE FROM verification_records WHERE verification_id = %s",
    ):
        with pytest.raises(pgerr.RestrictViolation):
            app.execute(statement, (doc,))
    assert db.scalar("SELECT status FROM verification_records WHERE verification_id = %s", (doc,)) == "approved"


# ------------------------------------------------------------------------------------------ API error mapping

def test_the_database_refusal_is_mapped_to_a_readable_422(app, db) -> None:
    tutor, suspended = db.tutor("pending_review"), db.user("admin", status="suspended")
    with pytest.raises(pgerr.CheckViolation) as exc:
        app.execute(
            "INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (%s, %s, 'approved')",
            (tutor, suspended),
        )
    response = sqlstate_response(exc.value)
    body = json.loads(response.body)
    assert response.status_code == 422 and body["error"]["code"] == "business_rule"
    assert NOT_ACTIVE_ADMIN in body["error"]["message"]
