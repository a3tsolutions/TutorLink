"""Dispute workflow orchestration. All decisions and participant actions are transaction-locked."""
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import BackgroundTasks
from psycopg import AsyncConnection
from psycopg.errors import CheckViolation, ForeignKeyViolation, UniqueViolation

from app.core.errors import AppError
from app.core import mailer
from app.core.config import Settings
from app.repositories import disputes, enquiries
from app.schemas.common import parse_id_or_404
from app.schemas.disputes import DisputeCreateInput, DisputeDecisionInput, DisputeResponseInput
from app.services.auth_service import AuthenticatedUser
from app.services.enquiry_service import parties_or_404

_NOT_FOUND = "That dispute was not found."
_OPEN = ("Open", "Awaiting other party", "Under admin review")
_GENERIC_NOTICE = "A TutorLink dispute needs your attention. Sign in to review the case and respond within 3 days."


async def _notify(settings: Settings, recipient: tuple[str, str] | None, subject: str) -> None:
    if recipient and recipient[0]:
        await mailer.send(settings, recipient[0], subject, _GENERIC_NOTICE)


async def _schedule_notice(background_tasks: BackgroundTasks | None, settings: Settings,
                           recipient: tuple[str, str] | None, subject: str) -> None:
    if not recipient or not recipient[0]:
        return
    if background_tasks is None:
        await _notify(settings, recipient, subject)
    else:
        background_tasks.add_task(_notify, settings, recipient, subject)


async def _full(conn: AsyncConnection, row: dict[str, Any]) -> dict[str, Any]:
    return {**row, **await disputes.children(conn, row["dispute_id"])}


async def create_party_case(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str,
                            payload: DisputeCreateInput, settings: Settings,
                            background_tasks: BackgroundTasks | None = None) -> dict[str, Any]:
    enquiry_id, parties = await parties_or_404(conn, user, raw_enquiry_id)
    if payload.interaction_id is not None:
        interaction = await _interaction_context(conn, payload.interaction_id)
        if interaction is None or interaction["enquiry_id"] != enquiry_id:
            raise AppError(404, "not_found", "That lesson was not found in this enquiry.")
        if interaction["interaction_type"] == "TRIAL_LESSON" and interaction["trial_scheduled_at"]:
            payload.incident_at = interaction["trial_scheduled_at"]
    _check_age(payload.incident_at, payload.is_urgent_safety)
    target = parties["parent_user_id"] if user.user_id == parties["tutor_user_id"] else parties["tutor_user_id"]
    try:
        async with conn.transaction():
            dispute_id = await disputes.insert_case(conn, enquiry_id=enquiry_id, interaction_id=payload.interaction_id,
                reporter_user_id=user.user_id, created_by_user_id=user.user_id, reason=payload.reason,
                description=payload.description, incident_at=payload.incident_at, urgent=payload.is_urgent_safety)
            await disputes.insert_evidence(conn, dispute_id, user.user_id, payload.evidence)
            await disputes.transition(conn, dispute_id, "Awaiting other party")
    except UniqueViolation as exc:
        if getattr(exc.diag, "constraint_name", None) == "uq_dispute_one_open_per_enquiry":
            raise AppError(409, "duplicate", "An open dispute already exists for this enquiry.") from exc
        raise
    recipient = await _recipient_for_party(conn, enquiry_id, user.user_id)
    await _schedule_notice(background_tasks, settings, recipient, "TutorLink dispute response requested")
    row = await disputes.get_case(conn, dispute_id, party_user_id=user.user_id)
    assert row is not None
    return await _full(conn, row)


async def create_admin_case(conn: AsyncConnection, user: AuthenticatedUser, reporter_user_id: int,
                            raw_enquiry_id: str, payload: DisputeCreateInput, settings: Settings,
                            background_tasks: BackgroundTasks | None = None) -> dict[str, Any]:
    enquiry_id=parse_id_or_404(raw_enquiry_id,"That enquiry was not found.")
    parties=await enquiries.get_enquiry_parties(conn,enquiry_id)
    if parties is None: raise AppError(404,"not_found","That enquiry was not found.")
    if reporter_user_id not in (parties["parent_user_id"], parties["tutor_user_id"]):
        raise AppError(422, "validation", "The reported person must be a participant in this enquiry.")
    if payload.interaction_id is not None:
        interaction = await _interaction_context(conn, payload.interaction_id)
        if interaction is None or interaction["enquiry_id"] != enquiry_id:
            raise AppError(404, "not_found", "That lesson was not found in this enquiry.")
        if interaction["interaction_type"] == "TRIAL_LESSON" and interaction["trial_scheduled_at"]:
            payload.incident_at = interaction["trial_scheduled_at"]
    _check_age(payload.incident_at, payload.is_urgent_safety)
    try:
        async with conn.transaction():
            dispute_id = await disputes.insert_case(conn, enquiry_id=enquiry_id, interaction_id=payload.interaction_id,
                reporter_user_id=reporter_user_id, created_by_user_id=user.user_id, reason=payload.reason,
                description=payload.description, incident_at=payload.incident_at, urgent=payload.is_urgent_safety)
            await disputes.insert_evidence(conn, dispute_id, user.user_id, payload.evidence)
            await disputes.transition(conn, dispute_id, "Awaiting other party")
    except UniqueViolation as exc:
        if getattr(exc.diag, "constraint_name", None) == "uq_dispute_one_open_per_enquiry":
            raise AppError(409, "duplicate", "An open dispute already exists for this enquiry.") from exc
        raise
    recipient = await _recipient_for_party(conn, enquiry_id, reporter_user_id)
    await _schedule_notice(background_tasks, settings, recipient, "TutorLink dispute response requested")
    row = await disputes.get_case(conn, dispute_id)
    assert row is not None
    return await _full(conn, row)


def _check_age(incident_at: datetime, urgent: bool) -> None:
    now = datetime.now(timezone.utc)
    if incident_at > now:
        raise AppError(422, "validation", "The incident time cannot be in the future.")
    if not urgent and (now - incident_at).total_seconds() > 7 * 86400:
        raise AppError(422, "validation", "Standard disputes must be raised within 7 days of the incident.")


async def _interaction_context(conn: AsyncConnection, interaction_id: int) -> dict[str, Any] | None:
    async with conn.cursor() as cur:
        await cur.execute("SELECT enquiry_id,interaction_type,trial_scheduled_at FROM tuition_interactions WHERE interaction_id=%s",(interaction_id,))
        row=await cur.fetchone()
    return None if row is None else {"enquiry_id":row[0],"interaction_type":row[1],"trial_scheduled_at":row[2]}


async def _recipient_for_party(conn: AsyncConnection, enquiry_id: int, user_id: int) -> tuple[str,str] | None:
    return await disputes.recipient(conn,enquiry_id,user_id)


async def party_cases(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str) -> list[dict[str, Any]]:
    enquiry_id, _ = await parties_or_404(conn,user,raw_enquiry_id)
    return [await _full(conn,row) for row in await disputes.list_party_cases(conn,enquiry_id,user.user_id)]


async def party_case(conn: AsyncConnection, user: AuthenticatedUser, raw_id: str) -> dict[str, Any]:
    dispute_id=parse_id_or_404(raw_id,_NOT_FOUND)
    row=await disputes.get_case(conn,dispute_id,party_user_id=user.user_id)
    if row is None: raise AppError(404,"not_found",_NOT_FOUND)
    return await _full(conn,row)


async def respond(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str,payload: DisputeResponseInput,settings: Settings,
                  background_tasks: BackgroundTasks | None = None) -> None:
    dispute_id=parse_id_or_404(raw_id,_NOT_FOUND)
    try:
        async with conn.transaction():
            row=await disputes.lock_case(conn,dispute_id)
            if row is None or user.user_id not in (row["parent_user_id"],row["tutor_user_id"]): raise AppError(404,"not_found",_NOT_FOUND)
            if user.user_id==row["reporter_user_id"]: raise AppError(403,"forbidden","Only the other party can respond.")
            if row["status"] not in ("Open","Awaiting other party","Under admin review") or datetime.now(timezone.utc)>row["response_deadline"]:
                raise AppError(409,"conflict","The response deadline has passed or this case is no longer accepting responses.")
            await disputes.insert_response(conn,dispute_id,user.user_id,payload.response_text)
            await disputes.insert_evidence(conn,dispute_id,user.user_id,payload.evidence)
            await disputes.transition(conn,dispute_id,"Under admin review")
    except UniqueViolation as exc:
        raise AppError(409,"duplicate","A response has already been recorded for this dispute.") from exc
    recipient=await _recipient_for_party(conn,row["enquiry_id"],user.user_id)
    await _schedule_notice(background_tasks,settings,recipient,"TutorLink dispute update")


async def withdraw(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str) -> None:
    dispute_id=parse_id_or_404(raw_id,_NOT_FOUND)
    async with conn.transaction():
        row=await disputes.lock_case(conn,dispute_id)
        if row is None or row["reporter_user_id"]!=user.user_id: raise AppError(404,"not_found",_NOT_FOUND)
        if row["status"] not in _OPEN: raise AppError(409,"conflict","This dispute is already closed.")
        if row["is_urgent_safety"]:
            await conn.execute("UPDATE disputes SET withdrawn_at=statement_timestamp(),withdrawn_by_user_id=%s,status='Under admin review' WHERE dispute_id=%s",(user.user_id,dispute_id))
        else:
            await conn.execute("UPDATE disputes SET withdrawn_at=statement_timestamp(),withdrawn_by_user_id=%s,status='Withdrawn' WHERE dispute_id=%s",(user.user_id,dispute_id))


async def list_admin(conn: AsyncConnection,user: AuthenticatedUser,status: str|None,limit: int,offset: int) -> list[dict[str,Any]]:
    _active_admin(user)
    return [await _full(conn,row) for row in await disputes.list_admin(conn,status,limit,offset)]


async def admin_case(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str) -> dict[str,Any]:
    _active_admin(user)
    dispute_id=parse_id_or_404(raw_id,_NOT_FOUND)
    row=await disputes.get_case(conn,dispute_id)
    if row is None: raise AppError(404,"not_found",_NOT_FOUND)
    return await _full(conn,row)


def _active_admin(user: AuthenticatedUser) -> None:
    if user.role!="admin" or not user.is_active: raise AppError(403,"forbidden","An active admin account is required.")


async def review(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str) -> None:
    _active_admin(user); dispute_id=parse_id_or_404(raw_id,_NOT_FOUND)
    async with conn.transaction():
        row=await disputes.lock_case(conn,dispute_id)
        if row is None: raise AppError(404,"not_found",_NOT_FOUND)
        if row["status"]!="Awaiting other party": raise AppError(409,"conflict","This dispute cannot enter review from its current state.")
        if not row["is_urgent_safety"] and datetime.now(timezone.utc)<row["response_deadline"]:
            children=await disputes.children(conn,dispute_id)
            if not children["responses"]: raise AppError(409,"conflict","The response window is still open.")
        await disputes.transition(conn,dispute_id,"Under admin review")


async def decide(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str,payload: DisputeDecisionInput,appeal_id: int|None=None) -> None:
    _active_admin(user); dispute_id=parse_id_or_404(raw_id,_NOT_FOUND)
    async with conn.transaction():
        row=await disputes.lock_case(conn,dispute_id)
        if row is None: raise AppError(404,"not_found",_NOT_FOUND)
        if row["status"]!="Under admin review": raise AppError(409,"conflict","Only a dispute under admin review may be decided.")
        child_records=await disputes.children(conn,dispute_id)
        if not child_records["responses"] and datetime.now(timezone.utc)<row["response_deadline"]:
            raise AppError(409,"conflict","The other party’s 3-day response window is still open.")
        if payload.outcome=="withdrawn": raise AppError(422,"validation","Only the reporter may withdraw a dispute.")
        if appeal_id is not None:
            async with conn.cursor() as cur:
                await cur.execute("SELECT dispute_id FROM dispute_appeals WHERE dispute_appeal_id=%s",(appeal_id,)); a=await cur.fetchone()
            if not a or a[0]!=dispute_id: raise AppError(404,"not_found","That appeal was not found.")
        try:
            await disputes.insert_decision(conn,dispute_id,appeal_id,user.user_id,payload.outcome,payload.reason)
        except CheckViolation as exc:
            if "different active admin" in str(exc): raise AppError(409,"conflict","An appeal must be reviewed by a different active admin.") from exc
            raise
        except UniqueViolation as exc:
            raise AppError(409,"duplicate","A decision has already been recorded.") from exc


async def appeal(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str,reason: str,settings: Settings,
                 background_tasks: BackgroundTasks | None = None) -> None:
    dispute_id=parse_id_or_404(raw_id,_NOT_FOUND)
    try:
        async with conn.transaction():
            row=await disputes.lock_case(conn,dispute_id)
            if row is None or user.user_id not in (row["parent_user_id"],row["tutor_user_id"]): raise AppError(404,"not_found",_NOT_FOUND)
            if row["status"] not in ("Resolved","Closed"): raise AppError(409,"conflict","Only a decided case can be appealed.")
            async with conn.cursor() as cur:
                await cur.execute("SELECT decided_at FROM dispute_decisions WHERE dispute_id=%s AND appeal_id IS NULL",(dispute_id,)); decision=await cur.fetchone()
            if not decision or datetime.now(timezone.utc)>(decision[0].replace(tzinfo=timezone.utc) if decision[0].tzinfo is None else decision[0])+timedelta(days=7):
                raise AppError(409,"conflict","The seven-day appeal window has passed.")
            await disputes.insert_appeal(conn,dispute_id,user.user_id,reason)
            await disputes.transition(conn,dispute_id,"Under admin review")
    except UniqueViolation as exc:
        raise AppError(409,"duplicate","One appeal has already been recorded for this dispute.") from exc
    # No mail includes statements, evidence, or outcomes.
    await _schedule_notice(background_tasks,settings,await _recipient_for_party(conn,row["enquiry_id"],user.user_id),"TutorLink dispute appeal received")
