"""REAL PostgreSQL concurrency tests (see conftest.py). Each request runs on its own connection as the application
role, with all triggers enabled. Two kinds of test:

* deterministic: a rival transaction holds a row lock and then commits a decision; the service call must queue behind
  the lock and then observe the NEW state (this fails against the old "check then insert" SQL);
* stress: many simultaneous requests; the invariants (one winner, one history row, consistent status) must hold.
"""
from __future__ import annotations

import asyncio

import psycopg
import pytest

from app.core.errors import AppError
from app.schemas.admin import ProfileModerationInput, ReviewModerationInput, VerificationDecisionInput
from app.schemas.tutor import VerificationInput
from app.services import admin_service, tutor_listing_service
from app.repositories import admin as admin_repo
from tests.integration.support import (
    admin_user, app_conn, conflicts, run_concurrently, successes, wait_until_blocked,
)
from tests.support import make_user

pytestmark = [pytest.mark.anyio]
ROUNDS = 5


# ---------------------------------------------------------------- profile moderation

async def test_profile_moderation_stress_one_approval_and_one_terminal_decision_at_most(pg, db) -> None:
    decisions = ["approved", "rejected", "changes_requested", "approved", "rejected", "changes_requested"]
    for _ in range(ROUNDS):
        tutor = db.tutor("pending_review")
        admins = [db.user("admin") for _ in decisions]

        def job(admin_id, decision):
            async def run(conn):
                payload = ProfileModerationInput(decision=decision, reason=None if decision == "approved" else "Because")
                return await admin_service.moderate_profile(conn, admin_user(admin_id), str(tutor), payload)
            return run

        results = await run_concurrently(pg, [job(a, d) for a, d in zip(admins, decisions)])
        assert successes(results) + conflicts(results) == len(decisions), results
        history = db.profile_decisions(tutor)
        assert len(history) == successes(results) and 1 <= len(history) <= 2  # one row per accepted request
        terminal = [d for d in history if d != "approved"]
        assert history.count("approved") <= 1 and len(terminal) <= 1  # no duplicate approval / second terminal decision
        if history.count("approved") and terminal:
            assert history == ["approved", terminal[0]]  # a rejection can only FOLLOW an approval
        expected = terminal[0] if terminal else "pending_review"
        assert db.scalar("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor,)) == expected


async def test_profile_moderation_waits_for_the_lock_and_then_sees_the_rival_decision(pg, db) -> None:
    tutor, rival, me = db.tutor("pending_review"), db.user("admin"), db.user("admin")
    async with app_conn(pg) as holder:
        tx = holder.transaction()
        await tx.__aenter__()
        await admin_repo.lock_profile(holder, tutor)  # the rival admin is "in the middle of" deciding
        async with app_conn(pg) as mine:
            task = asyncio.create_task(admin_service.moderate_profile(
                mine, admin_user(me), str(tutor), ProfileModerationInput(decision="rejected", reason="Mine")))
            await wait_until_blocked(db)  # really queued behind the lock, not racing past it
            assert not task.done()
            await admin_repo.insert_profile_moderation(holder, admin_user_id=rival, tutor_id=tutor,
                                                       decision="changes_requested", reason="Theirs")
            await tx.__aexit__(None, None, None)  # rival commits
            with pytest.raises(AppError) as err:
                await task
    assert err.value.status_code == 409
    assert db.profile_decisions(tutor) == ["changes_requested"]  # only the rival's decision exists
    assert db.scalar("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor,)) == "changes_requested"


async def test_double_approve_is_a_conflict_but_publish_still_works(pg, db) -> None:
    tutor = db.tutor("pending_review")
    db.make_publishable(tutor, approve_profile=False)
    admin = db.user("admin")
    async with app_conn(pg) as conn:
        approve = ProfileModerationInput(decision="approved")
        await admin_service.moderate_profile(conn, admin_user(admin), str(tutor), approve)
        with pytest.raises(AppError) as err:
            await admin_service.moderate_profile(conn, admin_user(admin), str(tutor), approve)
        assert err.value.status_code == 409
        await admin_service.publish_profile(conn, admin_user(admin), str(tutor))
    assert db.profile_decisions(tutor) == ["approved"]
    assert db.scalar("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor,)) == "published"


async def test_an_approved_but_unpublished_submission_can_still_be_rejected_once(pg, db) -> None:
    tutor = db.tutor("pending_review")
    admins = [db.user("admin") for _ in range(4)]
    async with app_conn(pg) as conn:
        await admin_service.moderate_profile(conn, admin_user(admins[0]), str(tutor), ProfileModerationInput(decision="approved"))

    def job(a):
        async def run(conn):
            return await admin_service.moderate_profile(conn, admin_user(a), str(tutor),
                                                        ProfileModerationInput(decision="rejected", reason="Fake document"))
        return run

    results = await run_concurrently(pg, [job(a) for a in admins[1:]])
    assert successes(results) == 1 and conflicts(results) == 2
    assert db.profile_decisions(tutor) == ["approved", "rejected"]
    assert db.scalar("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor,)) == "rejected"


async def test_a_new_submission_starts_a_new_review_cycle(pg, db) -> None:
    tutor, admin = db.tutor("pending_review"), db.user("admin")
    async with app_conn(pg) as conn:
        await admin_service.moderate_profile(conn, admin_user(admin), str(tutor),
                                             ProfileModerationInput(decision="changes_requested", reason="Fix bio"))
        # the tutor edits and resubmits (status -> pending_review; the guard trigger stamps a fresh submission time)
        await conn.execute("UPDATE tutor_profiles SET profile_status = 'pending_review' WHERE tutor_id = %s", (tutor,))
        await admin_service.moderate_profile(conn, admin_user(admin), str(tutor), ProfileModerationInput(decision="approved"))
    assert db.profile_decisions(tutor) == ["changes_requested", "approved"]


async def test_take_down_of_a_published_profile_is_serialised(pg, db) -> None:
    tutor = db.tutor("published")
    admins = [db.user("admin") for _ in range(4)]

    def job(a):
        async def run(conn):
            return await admin_service.moderate_profile(
                conn, admin_user(a), str(tutor), ProfileModerationInput(decision="rejected", reason="Complaint"))
        return run

    results = await run_concurrently(pg, [job(a) for a in admins])
    assert successes(results) == 1 and conflicts(results) == 3
    assert db.profile_decisions(tutor) == ["rejected"]


# ---------------------------------------------------------------- publish

async def test_concurrent_publish_publishes_once(pg, db) -> None:
    tutor = db.tutor("pending_review", publishable=True)
    admins = [db.user("admin") for _ in range(4)]

    def job(a):
        async def run(conn):
            return await admin_service.publish_profile(conn, admin_user(a), str(tutor))
        return run

    results = await run_concurrently(pg, [job(a) for a in admins])
    assert successes(results) == 1 and conflicts(results) == 3, results
    assert db.scalar("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor,)) == "published"


async def test_publish_after_a_rival_rejection_is_a_conflict(pg, db) -> None:
    tutor, rival, me = db.tutor("pending_review", publishable=True), db.user("admin"), db.user("admin")
    async with app_conn(pg) as holder:
        tx = holder.transaction()
        await tx.__aenter__()
        await admin_repo.lock_profile(holder, tutor)
        async with app_conn(pg) as mine:
            task = asyncio.create_task(admin_service.publish_profile(mine, admin_user(me), str(tutor)))
            await wait_until_blocked(db)
            await admin_repo.insert_profile_moderation(holder, admin_user_id=rival, tutor_id=tutor,
                                                       decision="rejected", reason="Nope")
            await tx.__aexit__(None, None, None)
            with pytest.raises(AppError) as err:
                await task
    assert err.value.status_code == 409
    assert db.scalar("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor,)) == "rejected"


# ---------------------------------------------------------------- review moderation

async def test_review_moderation_stress_history_alternates_and_matches_status(pg, db) -> None:
    for _ in range(ROUNDS):
        review = db.review("visible")
        plan = ["hide", "hide", "restore", "hide", "restore", "restore", "hide", "restore"]
        admins = [db.user("admin") for _ in plan]

        def job(a, d):
            async def run(conn):
                payload = ReviewModerationInput(decision=d, reason="Abusive" if d == "hide" else None)
                return await admin_service.moderate_review(conn, admin_user(a), str(review), payload)
            return run

        results = await run_concurrently(pg, [job(a, d) for a, d in zip(admins, plan)])
        assert all(r is None or (isinstance(r, AppError) and r.status_code == 409) for r in results), results
        history = db.review_decisions(review)
        assert len(history) == successes(results) and history  # one row per accepted request, none per conflict
        assert history[0] == "hide"  # a visible review can only be hidden first
        assert all(a != b for a, b in zip(history, history[1:])), history  # never hide,hide or restore,restore
        expected = "hidden" if history[-1] == "hide" else "visible"
        assert db.scalar("SELECT moderation_status FROM reviews WHERE review_id = %s", (review,)) == expected


async def test_simultaneous_identical_hides_record_one_decision(pg, db) -> None:
    review = db.review("visible")
    admins = [db.user("admin") for _ in range(6)]

    def job(a):
        async def run(conn):
            return await admin_service.moderate_review(conn, admin_user(a), str(review),
                                                       ReviewModerationInput(decision="hide", reason="Abusive"))
        return run

    results = await run_concurrently(pg, [job(a) for a in admins])
    assert successes(results) == 1 and conflicts(results) == 5
    assert db.review_decisions(review) == ["hide"]


async def test_review_moderation_waits_for_the_lock_and_sees_the_rival_hide(pg, db) -> None:
    review, rival, me = db.review("visible"), db.user("admin"), db.user("admin")
    async with app_conn(pg) as holder:
        tx = holder.transaction()
        await tx.__aenter__()
        assert await admin_repo.lock_review(holder, review) == "visible"
        async with app_conn(pg) as mine:
            task = asyncio.create_task(admin_service.moderate_review(
                mine, admin_user(me), str(review), ReviewModerationInput(decision="hide", reason="Mine")))
            await wait_until_blocked(db)
            await admin_repo.insert_review_moderation(holder, admin_user_id=rival, review_id=review,
                                                      decision="hide", reason="Theirs")
            await tx.__aexit__(None, None, None)
            with pytest.raises(AppError) as err:
                await task
    assert err.value.status_code == 409 and "already hidden" in str(err.value)
    assert db.review_decisions(review) == ["hide"]


# ---------------------------------------------------------------- verification

async def test_verification_submissions_stress_one_pending_record(pg, db) -> None:
    for _ in range(ROUNDS):
        tutor = db.tutor("draft")
        user = make_user("tutor", tutor_id=tutor)

        def job():
            async def run(conn):
                return await tutor_listing_service.submit_verification(
                    conn, user, VerificationInput(verification_type="identity", document_reference="https://docs.example/id"))
            return run

        results = await run_concurrently(pg, [job() for _ in range(8)])
        assert successes(results) == 1 and conflicts(results) == 7, results
        assert db.scalar("SELECT count(*) FROM verification_records WHERE tutor_id = %s AND status = 'pending'", (tutor,)) == 1


async def test_verification_types_are_independent(pg, db) -> None:
    tutor = db.tutor("draft")
    user = make_user("tutor", tutor_id=tutor)

    def job(kind):
        async def run(conn):
            return await tutor_listing_service.submit_verification(
                conn, user, VerificationInput(verification_type=kind, document_reference="https://docs.example/x"))
        return run

    results = await run_concurrently(pg, [job("identity"), job("qualification"), job("identity"), job("qualification")])
    assert successes(results) == 2 and conflicts(results) == 2
    assert db.scalar("SELECT count(DISTINCT verification_type) FROM verification_records WHERE tutor_id = %s", (tutor,)) == 2


async def test_resubmission_after_rejection_allows_exactly_one_new_record(pg, db) -> None:
    tutor = db.tutor("draft")
    db.verification(tutor, "identity", "rejected")
    user = make_user("tutor", tutor_id=tutor)

    def job():
        async def run(conn):
            return await tutor_listing_service.submit_verification(
                conn, user, VerificationInput(verification_type="identity", document_reference="https://docs.example/new"))
        return run

    results = await run_concurrently(pg, [job() for _ in range(6)])
    assert successes(results) == 1 and conflicts(results) == 5
    assert db.scalar("SELECT count(*) FROM verification_records WHERE tutor_id = %s", (tutor,)) == 2


async def test_submission_is_refused_while_approved_and_while_pending(pg, db) -> None:
    tutor = db.tutor("draft")
    user = make_user("tutor", tutor_id=tutor)
    db.verification(tutor, "identity", "approved")
    async with app_conn(pg) as conn:
        with pytest.raises(AppError) as err:
            await tutor_listing_service.submit_verification(
                conn, user, VerificationInput(verification_type="identity", document_reference="https://docs.example/x"))
    assert err.value.status_code == 409 and "approved" in str(err.value)


async def test_concurrent_decisions_on_one_document_decide_it_once(pg, db) -> None:
    tutor = db.tutor("pending_review")
    doc = db.verification(tutor, "identity", "pending")
    admins = [db.user("admin") for _ in range(4)]
    statuses = ["approved", "rejected", "approved", "rejected"]

    def job(a, s):
        async def run(conn):
            return await admin_service.decide_verification(conn, admin_user(a), str(doc),
                                                           VerificationDecisionInput(status=s))
        return run

    results = await run_concurrently(pg, [job(a, s) for a, s in zip(admins, statuses)])
    assert successes(results) == 1 and conflicts(results) == 3
    final = db.scalar("SELECT status FROM verification_records WHERE verification_id = %s", (doc,))
    winner = admins[[i for i, r in enumerate(results) if r is None][0]]
    assert db.scalar("SELECT reviewed_by_admin_id FROM verification_records WHERE verification_id = %s", (doc,)) == winner
    assert final == statuses[results.index(None)]


# ---------------------------------------------------------------- rollback and guards

async def test_failed_moderation_rolls_back_and_releases_the_lock(pg, db) -> None:
    tutor, parent = db.tutor("pending_review"), db.user("parent")
    async with app_conn(pg) as conn:
        # a non-admin id makes the database trigger raise check_violation after the row lock was taken
        with pytest.raises(psycopg.errors.CheckViolation):
            await admin_service.moderate_profile(conn, admin_user(parent), str(tutor), ProfileModerationInput(decision="approved"))
        assert conn.info.transaction_status == psycopg.pq.TransactionStatus.IDLE  # nothing left open
    assert db.profile_decisions(tutor) == []
    async with app_conn(pg) as other:  # the lock is gone: NOWAIT would raise LockNotAvailable if it were still held
        async with other.transaction():
            await other.execute("SELECT 1 FROM tutor_profiles WHERE tutor_id = %s FOR UPDATE NOWAIT", (tutor,))


async def test_row_locks_refuse_to_run_outside_a_transaction(pg, db) -> None:
    tutor, review = db.tutor("pending_review"), db.review("visible")
    async with app_conn(pg) as conn:
        with pytest.raises(RuntimeError):
            await admin_repo.lock_profile(conn, tutor)
        with pytest.raises(RuntimeError):
            await admin_repo.lock_review(conn, review)


async def test_unknown_ids_are_404(pg, db) -> None:
    admin = db.user("admin")
    async with app_conn(pg) as conn:
        for coro in (
            admin_service.moderate_profile(conn, admin_user(admin), "999", ProfileModerationInput(decision="approved")),
            admin_service.moderate_review(conn, admin_user(admin), "999", ReviewModerationInput(decision="restore")),
            admin_service.decide_verification(conn, admin_user(admin), "999", VerificationDecisionInput(status="approved")),
            admin_service.publish_profile(conn, admin_user(admin), "999"),
        ):
            with pytest.raises(AppError) as err:
                await coro
            assert err.value.status_code == 404


async def test_history_tables_stay_append_only_for_the_application_role(pg, db) -> None:
    tutor, admin = db.tutor("pending_review"), db.user("admin")
    async with app_conn(pg) as conn:
        await admin_service.moderate_profile(conn, admin_user(admin), str(tutor), ProfileModerationInput(decision="approved"))
        with pytest.raises(psycopg.errors.RestrictViolation):
            await conn.execute("UPDATE profile_moderation_records SET decision = 'rejected', reason = 'x'")
        with pytest.raises(psycopg.errors.RestrictViolation):
            await conn.execute("DELETE FROM profile_moderation_records")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            await conn.execute("DELETE FROM review_moderation_records")
