"""Real HTTP, service, trigger and constraint regression tests for cancellation and lesson workflows."""
from __future__ import annotations

import asyncio
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg import AsyncConnection

from app.api.deps import get_conn, optional_user
from app.core.config import Settings
from app.core.errors import AppError
from app.main import create_app
from app.repositories import tuition_interactions
from app.schemas.lessons import TrialOutcomeInput, TrialScheduleInput
from app.services import lesson_service
from tests.integration.support import app_conn, run_concurrently
from tests.support import make_user

ROOT = Path(__file__).parents[3]
MIGRATION_004 = ROOT / "database" / "migrations" / "004_one_interaction_per_enquiry.sql"
ROLLBACK_004 = ROOT / "database" / "rollbacks" / "004_one_interaction_per_enquiry_rollback.sql"

ORIGIN = "http://localhost:5173"
HEADERS = {"Origin": ORIGIN}


@pytest.fixture
def workflow(pg: dict[str, str], db) -> dict[str, int]:
    parent_user = db.user("parent")
    parent_profile = db._one(
        "INSERT INTO parent_profiles(user_id, preferred_contact_method) VALUES (%s, 'email') "
        "RETURNING parent_profile_id", (parent_user,)
    )
    tutor_id = db.tutor("published")
    tutor_user = db.scalar("SELECT user_id FROM tutor_profiles WHERE tutor_id=%s", (tutor_id,))
    outsider_user = db.user("parent")
    outsider_profile = db._one(
        "INSERT INTO parent_profiles(user_id) VALUES (%s) RETURNING parent_profile_id", (outsider_user,)
    )
    student_id = db._one(
        "INSERT INTO student_profiles(parent_profile_id, student_name) VALUES (%s, 'Synthetic student') "
        "RETURNING student_id", (parent_profile,)
    )
    enquiry_id = db._one(
        "INSERT INTO enquiries(parent_profile_id, student_id, tutor_id, message, status) "
        "VALUES (%s, %s, %s, 'Synthetic workflow fixture', 'Accepted') RETURNING enquiry_id",
        (parent_profile, student_id, tutor_id),
    )
    outsider_student = db._one(
        "INSERT INTO student_profiles(parent_profile_id, student_name) VALUES (%s, 'Pending fixture') "
        "RETURNING student_id", (outsider_profile,)
    )
    pending_enquiry_id = db._one(
        "INSERT INTO enquiries(parent_profile_id, student_id, tutor_id, message, status) "
        "VALUES (%s, %s, %s, 'Pending fixture', 'Pending') RETURNING enquiry_id",
        (outsider_profile, outsider_student, tutor_id),
    )
    return {
        "parent_user": parent_user,
        "parent_profile": parent_profile,
        "tutor_user": tutor_user,
        "tutor_id": tutor_id,
        "outsider_user": outsider_user,
        "outsider_profile": outsider_profile,
        "enquiry_id": enquiry_id,
        "pending_enquiry_id": pending_enquiry_id,
    }


@pytest.fixture
def workflow_client(pg: dict[str, str]) -> Iterator[tuple[TestClient, dict[str, object]]]:
    actor: dict[str, object] = {"user": None}
    app = create_app(
        Settings(database_url="postgresql://unused", session_secret="s" * 40, cors_origins=ORIGIN),
        connect_database=False,
    )

    async def real_connection():
        conn = await AsyncConnection.connect(pg["app"], autocommit=True)
        try:
            yield conn
        finally:
            await conn.close()

    async def signed_in_user():
        return actor["user"]

    app.dependency_overrides[get_conn] = real_connection
    app.dependency_overrides[optional_user] = signed_in_user
    with TestClient(app) as client:
        yield client, actor
    app.dependency_overrides.clear()


def _users(ids: dict[str, int]):
    parent = make_user("parent", user_id=ids["parent_user"], parent_profile_id=ids["parent_profile"])
    tutor = make_user("tutor", user_id=ids["tutor_user"], tutor_id=ids["tutor_id"])
    outsider = make_user("parent", user_id=ids["outsider_user"], parent_profile_id=ids["outsider_profile"])
    return parent, tutor, outsider


def test_migration_008_aborts_atomically_for_legacy_trial(pg) -> None:
    assert pg["trial_preflight_sqlstate"] == "P0001"
    assert pg["legacy_trial_preserved"] == "true"


def test_duplicate_interaction_is_a_conflict_through_http(pg, db, workflow, workflow_client) -> None:
    parent, _, _ = _users(workflow)
    client, actor = workflow_client
    actor["user"] = parent
    first = client.post(
        f"/v1/enquiries/{workflow['enquiry_id']}/trial-schedule",
        json={"scheduled_at": "2027-02-12T16:00:00+05:30"}, headers=HEADERS,
    )
    second = client.post(
        f"/v1/enquiries/{workflow['enquiry_id']}/trial-schedule",
        json={"scheduled_at": "2027-02-13T16:00:00+05:30"}, headers=HEADERS,
    )
    assert first.status_code == 201
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "duplicate"
    assert "already been reported" in second.json()["error"]["message"]
    assert db.scalar("SELECT count(*) FROM tuition_interactions WHERE enquiry_id=%s", (workflow["enquiry_id"],)) == 1


def test_reporter_authorization_and_atomic_update_guard(pg, db, workflow, workflow_client) -> None:
    parent, tutor, _ = _users(workflow)
    client, actor = workflow_client
    actor["user"] = parent
    created = client.post(
        f"/v1/enquiries/{workflow['enquiry_id']}/interactions",
        json={"interaction_type": "ONGOING_TUITION", "interaction_status": "Active"}, headers=HEADERS,
    )
    assert created.status_code == 201
    interaction_id = int(created.json()["interaction_id"])

    actor["user"] = tutor
    denied = client.patch(f"/v1/interactions/{interaction_id}", json={"interaction_status": "Completed"}, headers=HEADERS)
    assert denied.status_code == 403

    # The repository update includes the trusted session user in its WHERE clause, so it cannot update
    # another reporter's row even if service-layer authorization regresses.
    async def mismatched_reporter_update(conn):
        return await tuition_interactions.update_interaction_status(
            conn, interaction_id=interaction_id, reported_by_user_id=tutor.user_id, interaction_status="Completed"
        )
    async def run_guard():
        async with app_conn(pg) as conn:
            return await mismatched_reporter_update(conn)
    assert asyncio.run(run_guard()) is False

    actor["user"] = parent
    allowed = client.patch(f"/v1/interactions/{interaction_id}", json={"interaction_status": "Completed"}, headers=HEADERS)
    assert allowed.status_code == 204
    own_confirm = client.post(f"/v1/interactions/{interaction_id}/confirm", headers=HEADERS)
    assert own_confirm.status_code == 403
    premature_review = client.post(
        f"/v1/interactions/{interaction_id}/review", json={"rating": 5}, headers=HEADERS
    )
    assert premature_review.status_code == 422
    assert premature_review.json()["error"]["code"] == "business_rule"
    actor["user"] = tutor
    confirmed = client.post(f"/v1/interactions/{interaction_id}/confirm", headers=HEADERS)
    assert confirmed.status_code == 204
    actor["user"] = parent
    after_confirm = client.patch(f"/v1/interactions/{interaction_id}", json={"interaction_status": "Scheduled"}, headers=HEADERS)
    assert after_confirm.status_code == 409
    actor["user"] = tutor
    tutor_review = client.post(f"/v1/interactions/{interaction_id}/review", json={"rating": 5}, headers=HEADERS)
    assert tutor_review.status_code == 403
    actor["user"] = parent
    review = client.post(
        f"/v1/interactions/{interaction_id}/review",
        json={"rating": 5, "review_text": "Synthetic review"}, headers=HEADERS,
    )
    assert review.status_code == 201
    duplicate_review = client.post(f"/v1/interactions/{interaction_id}/review", json={"rating": 4}, headers=HEADERS)
    assert duplicate_review.status_code == 409
    assert db.scalar("SELECT count(*) FROM reviews WHERE interaction_id=%s", (interaction_id,)) == 1


def test_trial_schedule_replacement_outcome_counterproposal_and_pair_count(pg, db, workflow, workflow_client) -> None:
    parent, tutor, _ = _users(workflow)
    client, actor = workflow_client
    actor["user"] = parent
    created = client.post(f"/v1/enquiries/{workflow['enquiry_id']}/trial-schedule",
                          json={"scheduled_at": "2027-02-12T16:00:00+05:30"}, headers=HEADERS)
    assert created.status_code == 201
    interaction_id = int(created.json()["interaction_id"])

    # The other participant may replace the unconfirmed proposal; the first reporter must then confirm the latest one.
    actor["user"] = tutor
    replaced = client.patch(f"/v1/interactions/{interaction_id}/trial-schedule",
                            json={"scheduled_at": "2027-02-13T16:00:00+05:30"}, headers=HEADERS)
    assert replaced.status_code == 204
    # The tutor proposed the replacement, so the parent (the other party) must confirm it.
    actor["user"] = tutor
    self_confirm = client.post(f"/v1/interactions/{interaction_id}/trial-schedule/confirm", headers=HEADERS)
    assert self_confirm.status_code == 403
    actor["user"] = parent
    confirm = client.post(f"/v1/interactions/{interaction_id}/trial-schedule/confirm", headers=HEADERS)
    assert confirm.status_code == 204
    after_confirm = client.patch(f"/v1/interactions/{interaction_id}/trial-schedule",
                                json={"scheduled_at": "2027-02-14T16:00:00+05:30"}, headers=HEADERS)
    assert after_confirm.status_code == 409

    actor["user"] = parent
    first_outcome = client.post(f"/v1/interactions/{interaction_id}/trial-outcome", json={"outcome": "Completed"}, headers=HEADERS)
    assert first_outcome.status_code == 204
    assert db.scalar("SELECT trial_outcome IS NULL AND interaction_status='Scheduled' FROM tuition_interactions WHERE interaction_id=%s", (interaction_id,))
    actor["user"] = tutor
    counter = client.post(f"/v1/interactions/{interaction_id}/trial-outcome", json={"outcome": "Not Held"}, headers=HEADERS)
    assert counter.status_code == 204
    assert db.scalar("SELECT trial_outcome IS NULL AND trial_outcome_proposed='Not Held' AND trial_outcome_confirmer_user_id=%s FROM tuition_interactions WHERE interaction_id=%s", (parent.user_id, interaction_id))
    actor["user"] = parent
    agreed = client.post(f"/v1/interactions/{interaction_id}/trial-outcome", json={"outcome": "Not Held"}, headers=HEADERS)
    assert agreed.status_code == 204
    assert db.scalar("SELECT trial_outcome='Not Held' AND interaction_status='Not Held' AND trial_outcome_confirmed_at IS NOT NULL FROM tuition_interactions WHERE interaction_id=%s", (interaction_id,))
    assert db.scalar("SELECT count(*) FROM (SELECT DISTINCT e.parent_profile_id,e.tutor_id FROM tuition_interactions ti JOIN enquiries e USING(enquiry_id) WHERE ti.trial_scheduled_at IS NOT NULL) pairs") == 1


def test_completed_trial_requires_outcome_confirmation_and_remains_reviewable(db, workflow, workflow_client) -> None:
    parent, tutor, _ = _users(workflow)
    client, actor = workflow_client
    actor["user"] = parent
    created = client.post(f"/v1/enquiries/{workflow['enquiry_id']}/trial-schedule",
                          json={"scheduled_at": "2027-02-12T16:00:00+05:30"}, headers=HEADERS)
    interaction_id = int(created.json()["interaction_id"])
    actor["user"] = tutor
    assert client.post(f"/v1/interactions/{interaction_id}/trial-schedule/confirm", headers=HEADERS).status_code == 204
    actor["user"] = parent
    assert client.post(f"/v1/interactions/{interaction_id}/trial-outcome", json={"outcome": "Completed"}, headers=HEADERS).status_code == 204
    # A reported Completed outcome is not final and cannot be reviewed before the other participant confirms it.
    premature = client.post(f"/v1/interactions/{interaction_id}/review", json={"rating": 5}, headers=HEADERS)
    assert premature.status_code == 422
    actor["user"] = tutor
    assert client.post(f"/v1/interactions/{interaction_id}/trial-outcome", json={"outcome": "Completed"}, headers=HEADERS).status_code == 204
    actor["user"] = parent
    review = client.post(f"/v1/interactions/{interaction_id}/review", json={"rating": 5, "review_text": "Synthetic review"}, headers=HEADERS)
    assert review.status_code == 201
    assert db.scalar("SELECT trial_outcome='Completed' AND interaction_status='Completed' FROM tuition_interactions WHERE interaction_id=%s", (interaction_id,))


def test_cancellation_confirmation_is_authorized_and_changes_enquiry(pg, db, workflow, workflow_client) -> None:
    parent, tutor, outsider = _users(workflow)
    client, actor = workflow_client
    actor["user"] = parent
    created = client.post(f"/v1/enquiries/{workflow['enquiry_id']}/cancellation-requests", json={}, headers=HEADERS)
    assert created.status_code == 204
    duplicate = client.post(f"/v1/enquiries/{workflow['enquiry_id']}/cancellation-requests", json={}, headers=HEADERS)
    assert duplicate.status_code == 409
    request_id = db.scalar(
        "SELECT cancellation_request_id FROM enquiry_cancellation_requests WHERE enquiry_id=%s",
        (workflow["enquiry_id"],),
    )
    own_decision = client.post(f"/v1/cancellation-requests/{request_id}/decision", json={"decision": "Confirmed"}, headers=HEADERS)
    assert own_decision.status_code == 403
    actor["user"] = outsider
    hidden = client.post(f"/v1/cancellation-requests/{request_id}/decision", json={"decision": "Confirmed"}, headers=HEADERS)
    assert hidden.status_code == 404
    actor["user"] = tutor
    decided = client.post(f"/v1/cancellation-requests/{request_id}/decision", json={"decision": "Confirmed"}, headers=HEADERS)
    assert decided.status_code == 204
    assert db.scalar("SELECT status FROM enquiries WHERE enquiry_id=%s", (workflow["enquiry_id"],)) == "Cancelled"


def test_cancellation_rejection_and_pending_preconditions(pg, db, workflow, workflow_client) -> None:
    parent, tutor, outsider = _users(workflow)
    client, actor = workflow_client
    actor["user"] = outsider
    pending_cancel = client.post(
        f"/v1/enquiries/{workflow['pending_enquiry_id']}/cancellation-requests", json={}, headers=HEADERS
    )
    pending_interaction = client.post(
        f"/v1/enquiries/{workflow['pending_enquiry_id']}/trial-schedule",
        json={"scheduled_at": "2027-02-12T16:00:00+05:30"}, headers=HEADERS,
    )
    assert pending_cancel.status_code == 409
    assert pending_interaction.status_code == 409

    actor["user"] = parent
    created = client.post(f"/v1/enquiries/{workflow['enquiry_id']}/cancellation-requests", json={}, headers=HEADERS)
    assert created.status_code == 204
    request_id = db.scalar(
        "SELECT cancellation_request_id FROM enquiry_cancellation_requests WHERE enquiry_id=%s",
        (workflow["enquiry_id"],),
    )
    actor["user"] = tutor
    rejected = client.post(f"/v1/cancellation-requests/{request_id}/decision", json={"decision": "Rejected"}, headers=HEADERS)
    repeated = client.post(f"/v1/cancellation-requests/{request_id}/decision", json={"decision": "Rejected"}, headers=HEADERS)
    assert rejected.status_code == 204
    assert repeated.status_code == 409
    assert db.scalar("SELECT status FROM enquiries WHERE enquiry_id=%s", (workflow["enquiry_id"],)) == "Accepted"


@pytest.mark.asyncio
async def test_duplicate_interaction_race_has_one_winner(pg, workflow) -> None:
    parent, tutor, _ = _users(workflow)

    async def report(conn, actor):
        return await lesson_service.propose_trial_schedule(
            conn, actor, str(workflow["enquiry_id"]),
            TrialScheduleInput(scheduled_at=datetime.fromisoformat("2027-02-12T16:00:00+05:30")),
        )

    outcomes = await run_concurrently(pg, [lambda c: report(c, parent), lambda c: report(c, tutor)])
    created = [value for value in outcomes if isinstance(value, int)]
    conflicts = [value for value in outcomes if isinstance(value, AppError) and value.status_code == 409]
    assert len(created) == 1
    assert len(conflicts) == 1


@pytest.mark.asyncio
async def test_concurrent_outcome_proposals_serialize_without_lost_updates(pg, workflow, db) -> None:
    parent, tutor, _ = _users(workflow)
    async with app_conn(pg) as conn:
        interaction_id = await lesson_service.propose_trial_schedule(
            conn, parent, str(workflow["enquiry_id"]),
            TrialScheduleInput(scheduled_at=datetime.fromisoformat("2027-02-12T16:00:00+05:30")),
        )
        assert await tuition_interactions.confirm_trial_schedule(conn, interaction_id=interaction_id, user_id=tutor.user_id)

    async def record(conn, actor, outcome):
        return await lesson_service.record_trial_outcome(conn, actor, str(interaction_id), TrialOutcomeInput(outcome=outcome))

    outcomes = await run_concurrently(pg, [lambda c: record(c, parent, "Completed"), lambda c: record(c, tutor, "Not Held")])
    assert outcomes == ["proposed", "countered"] or outcomes == ["countered", "proposed"]
    state = db.conn.execute("SELECT trial_outcome, trial_outcome_proposed, trial_outcome_proposed_by_user_id, trial_outcome_confirmer_user_id, interaction_status FROM tuition_interactions WHERE interaction_id=%s", (interaction_id,)).fetchone()
    assert state[0] is None and state[1] in ("Completed", "Not Held") and state[2] != state[3] and state[4] == "Scheduled"


@pytest.mark.asyncio
async def test_concurrent_matching_outcome_confirmation_has_one_final_result(pg, db, workflow) -> None:
    parent, tutor, _ = _users(workflow)
    async with app_conn(pg) as conn:
        interaction_id = await lesson_service.propose_trial_schedule(
            conn, parent, str(workflow["enquiry_id"]), TrialScheduleInput(scheduled_at=datetime.fromisoformat("2027-02-12T16:00:00+05:30")))
        await tuition_interactions.confirm_trial_schedule(conn, interaction_id=interaction_id, user_id=tutor.user_id)
        await lesson_service.record_trial_outcome(conn, parent, str(interaction_id), TrialOutcomeInput(outcome="Completed"))

    async def confirm(conn, actor):
        return await lesson_service.record_trial_outcome(conn, actor, str(interaction_id), TrialOutcomeInput(outcome="Completed"))

    results = await run_concurrently(pg, [lambda c: confirm(c, parent), lambda c: confirm(c, tutor)])
    assert sum(x == "confirmed" for x in results) == 1
    assert sum(isinstance(x, AppError) and x.status_code in (403, 409) for x in results) == 1
    assert db.scalar(
        "SELECT trial_outcome='Completed' AND interaction_status='Completed' AND trial_outcome_confirmed_at IS NOT NULL "
        "FROM tuition_interactions WHERE interaction_id=%s",
        (interaction_id,),
    )


@pytest.mark.asyncio
async def test_api_role_inherits_l04_function_execute(pg) -> None:
    async with app_conn(pg) as conn:
        assert await (await conn.execute(
            "SELECT current_user, has_function_privilege(current_user, "
            "'public.fn_enquiry_parties(bigint)', 'EXECUTE')"
        )).fetchone() == (pg["api_role"], True)


def test_migration_004_precheck_and_rollback(pg, db, workflow) -> None:
    parent, _, _ = _users(workflow)
    enquiry_id = workflow["enquiry_id"]
    db.conn.execute("DROP INDEX public.uq_tuition_interactions_one_per_enquiry")
    for _ in range(2):
        db._one(
            "INSERT INTO tuition_interactions(enquiry_id, interaction_type, interaction_status, reported_by_user_id) "
            "VALUES (%s, 'ONGOING_TUITION', 'Active', %s) RETURNING interaction_id",
            (enquiry_id, parent.user_id),
        )

    with psycopg.connect(pg["super"], autocommit=True) as admin:
        with pytest.raises(psycopg.errors.CheckViolation) as exc:
            admin.execute(MIGRATION_004.read_text(encoding="utf-8"))
        assert exc.value.sqlstate == "23514"
        assert "resolve existing duplicate interactions" in exc.value.diag.message_primary
    # The failed migration deliberately aborts its transaction; use a fresh connection for recovery assertions.
    with psycopg.connect(pg["super"], autocommit=True) as admin:
        admin.execute("DELETE FROM tuition_interactions WHERE enquiry_id=%s", (enquiry_id,))
        admin.execute(MIGRATION_004.read_text(encoding="utf-8"))
        assert db.scalar("SELECT to_regclass('public.uq_tuition_interactions_one_per_enquiry') IS NOT NULL") is True
        assert db.scalar(
            "SELECT i.indisunique AND i.indisvalid AND i.indisready AND i.indpred IS NULL "
            "AND i.indnkeyatts=1 AND i.indnatts=1 AND a.attname='enquiry_id' "
            "FROM pg_index i JOIN pg_class ix ON ix.oid=i.indexrelid "
            "JOIN pg_class tbl ON tbl.oid=i.indrelid JOIN pg_namespace n ON n.oid=tbl.relnamespace "
            "JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum,ord) ON k.ord=1 "
            "JOIN pg_attribute a ON a.attrelid=tbl.oid AND a.attnum=k.attnum "
            "WHERE n.nspname='public' AND tbl.relname='tuition_interactions' "
            "AND ix.relname='uq_tuition_interactions_one_per_enquiry'"
        ) is True
        admin.execute(ROLLBACK_004.read_text(encoding="utf-8"))
        assert db.scalar("SELECT to_regclass('public.uq_tuition_interactions_one_per_enquiry') IS NULL") is True
        admin.execute(MIGRATION_004.read_text(encoding="utf-8"))
        assert db.scalar("SELECT to_regclass('public.uq_tuition_interactions_one_per_enquiry') IS NOT NULL") is True
