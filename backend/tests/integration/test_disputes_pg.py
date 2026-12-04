"""Dispute workflow integration tests using only the hard-fenced generated scratch databases."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from psycopg.errors import CheckViolation

from app.core.config import Settings
from app.core.errors import AppError
from app.schemas.disputes import DisputeCreateInput, DisputeDecisionInput, DisputeResponseInput
from app.services import dispute_service
from tests.integration.support import app_conn, conflicts, run_concurrently, successes
from tests.support import make_user

pytestmark=[pytest.mark.anyio]
SETTINGS=Settings(session_secret="d"*40)


def seed_pair(db):
    parent_user=db.user("parent")
    tutor_id=db.tutor("published")
    tutor_user=db.scalar("SELECT user_id FROM tutor_profiles WHERE tutor_id=%s",(tutor_id,))
    parent_profile=db._one("INSERT INTO parent_profiles(user_id) VALUES(%s) RETURNING parent_profile_id",(parent_user,))
    student=db._one("INSERT INTO student_profiles(parent_profile_id,student_name) VALUES(%s,'Dispute fixture') RETURNING student_id",(parent_profile,))
    enquiry=db._one("INSERT INTO enquiries(parent_profile_id,student_id,tutor_id,message,status) VALUES(%s,%s,%s,'Fixture','Accepted') RETURNING enquiry_id",(parent_profile,student,tutor_id))
    return parent_user,tutor_user,enquiry


def payload(*, interaction_id=None, urgent=False, incident_at=None):
    return DisputeCreateInput(interaction_id=interaction_id,reason="lesson_concern",description="The lesson did not match the agreed plan.",
        incident_at=incident_at or datetime.now(timezone.utc)-timedelta(hours=1),is_urgent_safety=urgent)


async def create(parent_id, enquiry_id, pg, *, interaction_id=None, urgent=False):
    async with app_conn(pg) as conn:
        return await dispute_service.create_party_case(conn,make_user("parent",user_id=parent_id),str(enquiry_id),payload(interaction_id=interaction_id,urgent=urgent),SETTINGS)


async def test_duplicate_open_case_and_legacy_review_gate_are_kept_in_sync(pg,db):
    parent,tutor,enquiry=seed_pair(db)
    interaction=db._one("""INSERT INTO tuition_interactions(enquiry_id,interaction_type,interaction_status,reported_by_user_id,
        trial_scheduled_at,trial_schedule_proposed_by_user_id,trial_schedule_actor_user_id)
        VALUES(%s,'TRIAL_LESSON','Scheduled',%s,now()-interval '1 day',%s,%s) RETURNING interaction_id""",(enquiry,parent,parent,parent))
    case=await create(parent,enquiry,pg,interaction_id=interaction)
    assert case["status"]=="Awaiting other party"
    assert db.scalar("SELECT dispute_status FROM tuition_interactions WHERE interaction_id=%s",(interaction,))=="Disputed"
    with pytest.raises(AppError) as duplicate:
        await create(parent,enquiry,pg,interaction_id=interaction)
    assert duplicate.value.status_code==409
    async with app_conn(pg) as conn:
        assert await dispute_service.party_case(conn,make_user("tutor",user_id=tutor),str(case["dispute_id"]))
        with pytest.raises(AppError) as stranger:
            await dispute_service.party_case(conn,make_user("parent",user_id=999999),str(case["dispute_id"]))
    assert stranger.value.status_code==404


async def test_response_deadline_missing_response_and_admin_review(pg,db):
    parent,tutor,enquiry=seed_pair(db); case=await create(parent,enquiry,pg)
    with db.conn.transaction():
        db.conn.execute("SET LOCAL session_replication_role='replica'")
        db.conn.execute("UPDATE disputes SET response_deadline=now()-interval '1 second' WHERE dispute_id=%s",(int(case["dispute_id"]),))
    async with app_conn(pg) as conn:
        with pytest.raises(AppError) as late:
            await dispute_service.respond(conn,make_user("tutor",user_id=tutor),str(case["dispute_id"]),DisputeResponseInput(response_text="Late response"),SETTINGS)
        assert late.value.status_code==409
        await dispute_service.review(conn,make_user("admin",user_id=db.user("admin")),str(case["dispute_id"]))
        await dispute_service.decide(conn,make_user("admin",user_id=db.scalar("SELECT user_id FROM users WHERE role='admin' ORDER BY user_id DESC LIMIT 1")),str(case["dispute_id"]),DisputeDecisionInput(outcome="closed_insufficient_information",reason="No response was received by the deadline."))
    assert db.scalar("SELECT status FROM disputes WHERE dispute_id=%s",(int(case["dispute_id"]),))=="Closed"


async def test_early_review_and_invalid_terminal_transition_are_rejected(pg,db):
    parent,_,enquiry=seed_pair(db); case=await create(parent,enquiry,pg)
    async with app_conn(pg) as conn:
        with pytest.raises(AppError) as early:
            await dispute_service.review(conn,make_user("admin",user_id=db.user("admin")),str(case["dispute_id"]))
    assert early.value.status_code==409
    with pytest.raises(CheckViolation) as invalid:
        with db.conn.transaction():
            db.conn.execute("UPDATE disputes SET status='Resolved' WHERE dispute_id=%s",(int(case["dispute_id"]),))
    assert invalid.value.sqlstate=="23514"
    assert db.scalar("SELECT status FROM disputes WHERE dispute_id=%s",(int(case["dispute_id"]),))=="Awaiting other party"


async def test_urgent_review_can_start_immediately_but_decision_waits_for_response_window(pg,db):
    parent,_,enquiry=seed_pair(db); case=await create(parent,enquiry,pg,urgent=True)
    async with app_conn(pg) as conn:
        await dispute_service.review(conn,make_user("admin",user_id=db.user("admin")),str(case["dispute_id"]))
        with pytest.raises(AppError) as early:
            await dispute_service.decide(conn,make_user("admin",user_id=db.user("admin")),str(case["dispute_id"]),DisputeDecisionInput(outcome="resolved_no_violation",reason="Review started."))
    assert early.value.status_code==409
    assert db.scalar("SELECT status FROM disputes WHERE dispute_id=%s",(int(case["dispute_id"]),))=="Under admin review"


async def test_appeal_requires_different_active_admin(pg,db):
    parent,tutor,enquiry=seed_pair(db); case=await create(parent,enquiry,pg)
    respondent=make_user("tutor",user_id=tutor)
    async with app_conn(pg) as conn:
        await dispute_service.respond(conn,respondent,str(case["dispute_id"]),DisputeResponseInput(response_text="I disagree with the report."),SETTINGS)
    admin_id=db.user("admin"); other_admin_id=db.user("admin")
    async with app_conn(pg) as conn:
        await dispute_service.decide(conn,make_user("admin",user_id=admin_id),str(case["dispute_id"]),DisputeDecisionInput(outcome="resolved_no_violation",reason="The available records do not support a violation."))
        await dispute_service.appeal(conn,make_user("parent",user_id=parent),str(case["dispute_id"]),"Please review the interaction record.",SETTINGS)
        with pytest.raises(AppError) as same_admin:
            await dispute_service.decide(conn,make_user("admin",user_id=admin_id),str(case["dispute_id"]),DisputeDecisionInput(outcome="closed_insufficient_information",reason="Reconsidered."),appeal_id=int(db.scalar("SELECT dispute_appeal_id FROM dispute_appeals WHERE dispute_id=%s",(int(case["dispute_id"]),))))
        assert same_admin.value.status_code==409
        await dispute_service.decide(conn,make_user("admin",user_id=other_admin_id),str(case["dispute_id"]),DisputeDecisionInput(outcome="resolved_warning_issued",reason="A warning was issued after review."),appeal_id=int(db.scalar("SELECT dispute_appeal_id FROM dispute_appeals WHERE dispute_id=%s",(int(case["dispute_id"]),))))
    assert db.scalar("SELECT count(*) FROM dispute_decisions WHERE dispute_id=%s",(int(case["dispute_id"]),))==2
    assert db.scalar("SELECT status FROM disputes WHERE dispute_id=%s",(int(case["dispute_id"]),))=="Resolved"


async def test_normal_withdrawal_closes_but_urgent_withdrawal_remains_for_review(pg,db):
    parent,_,enquiry=seed_pair(db); normal=await create(parent,enquiry,pg)
    async with app_conn(pg) as conn: await dispute_service.withdraw(conn,make_user("parent",user_id=parent),str(normal["dispute_id"]))
    assert db.scalar("SELECT status FROM disputes WHERE dispute_id=%s",(int(normal["dispute_id"]),))=="Withdrawn"
    p2,_,e2=seed_pair(db); urgent=await create(p2,e2,pg,urgent=True)
    async with app_conn(pg) as conn: await dispute_service.withdraw(conn,make_user("parent",user_id=p2),str(urgent["dispute_id"]))
    assert db.scalar("SELECT status FROM disputes WHERE dispute_id=%s",(int(urgent["dispute_id"]),))=="Under admin review"
    assert db.scalar("SELECT withdrawn_at IS NOT NULL FROM disputes WHERE dispute_id=%s",(int(urgent["dispute_id"]),)) is True


async def test_concurrent_attempts_create_only_one_open_case(pg,db):
    parent,_,enquiry=seed_pair(db)
    async def job(conn):
        return await dispute_service.create_party_case(conn,make_user("parent",user_id=parent),str(enquiry),payload(),SETTINGS)
    results=await run_concurrently(pg,[job,job])
    assert sum(not isinstance(r,BaseException) for r in results)==1,results
    assert sum(isinstance(r,AppError) and r.status_code==409 for r in results)==1,results
    assert db.scalar("SELECT count(*) FROM disputes WHERE enquiry_id=%s",(enquiry,))==1


async def test_concurrent_case_decisions_commit_once(pg,db):
    parent,tutor,enquiry=seed_pair(db); case=await create(parent,enquiry,pg)
    async with app_conn(pg) as conn:
        await dispute_service.respond(conn,make_user("tutor",user_id=tutor),str(case["dispute_id"]),DisputeResponseInput(response_text="Response."),SETTINGS)
    first,second=db.user("admin"),db.user("admin")
    async def decision(conn,admin_id):
        return await dispute_service.decide(conn,make_user("admin",user_id=admin_id),str(case["dispute_id"]),DisputeDecisionInput(outcome="resolved_no_violation",reason="Evidence reviewed."))
    results=await run_concurrently(pg,[lambda conn:decision(conn,first),lambda conn:decision(conn,second)])
    assert successes(results)==1 and conflicts(results)==1,results
    assert db.scalar("SELECT count(*) FROM dispute_decisions WHERE dispute_id=%s",(int(case["dispute_id"]),))==1
