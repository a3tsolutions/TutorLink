"""Cancellation requests, lessons (tuition_interactions) and reviews.

The database triggers enforce the rules about states (only an Accepted enquiry can have a cancellation request,
the other party must answer or confirm, only qualifying confirmed lessons can be reviewed, one review per lesson).
This module adds what the database cannot know: WHO is asking. A person who is not a party to the enquiry always
gets 404, so ids cannot be probed, and parent, tutor, reporter and reviewer ids always come from the session or
from the database, never from the request body.
"""
from typing import Any

from fastapi import BackgroundTasks
from psycopg import AsyncConnection
from psycopg.errors import UniqueViolation

from app.core.errors import AppError
from app.core.config import Settings
from app.repositories import enquiry_cancellation_requests, reviews, tuition_interactions
from app.schemas.common import parse_id_or_404
from app.schemas.lessons import (
    CancellationDecisionInput,
    CancellationRequestInput,
    ReportInteractionInput,
    ReviewInput,
    TrialOutcomeInput,
    TrialScheduleInput,
    UpdateInteractionStatusInput,
    status_problem,
)
from app.schemas.disputes import DisputeCreateInput, DisputeResponseInput, DisputeAppealInput
from app.services import dispute_service
from app.services.auth_service import AuthenticatedUser
from app.services.enquiry_service import parties_or_404

_REQUEST_NOT_FOUND = "That cancellation request was not found."
_LESSON_NOT_FOUND = "That lesson was not found."


# ---------- cancellation requests ----------

async def request_cancellation(
    conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str, payload: CancellationRequestInput
) -> None:
    """Parent or tutor of an Accepted enquiry asks to cancel it. The other party must then confirm or reject."""
    enquiry_id, parties = await parties_or_404(conn, user, raw_enquiry_id)
    if parties["status"] != "Accepted":
        raise AppError(409, "conflict", "Only an accepted enquiry can have a cancellation request.")
    try:
        async with conn.transaction():
            await enquiry_cancellation_requests.insert_cancellation_request(
                conn, enquiry_id=enquiry_id, requested_by_user_id=user.user_id, reason=payload.reason
            )
    except UniqueViolation as exc:
        if getattr(exc.diag, "constraint_name", None) == "uq_cancel_one_pending":
            raise AppError(409, "duplicate", "A cancellation request is already waiting for a response.") from exc
        raise


async def decide_cancellation(
    conn: AsyncConnection, user: AuthenticatedUser, raw_request_id: str, payload: CancellationDecisionInput
) -> None:
    """The OTHER party confirms or rejects. A confirmation cancels the enquiry (the database does that)."""
    request_id = parse_id_or_404(raw_request_id, _REQUEST_NOT_FOUND)
    request = await enquiry_cancellation_requests.get_cancellation_request(conn, request_id)
    if request is None or user.user_id not in (request["parent_user_id"], request["tutor_user_id"]):
        raise AppError(404, "not_found", _REQUEST_NOT_FOUND)
    if user.user_id == request["requested_by_user_id"]:
        raise AppError(403, "forbidden", "The other party has to answer this request.")
    if request["status"] != "Pending":
        raise AppError(409, "conflict", "This request has already been answered.")
    if request["enquiry_status"] != "Accepted":
        raise AppError(409, "conflict", "The enquiry is no longer accepted.")
    async with conn.transaction():
        changed = await enquiry_cancellation_requests.decide_cancellation_request(
            conn,
            cancellation_request_id=request_id,
            status=payload.decision,
            responded_by_user_id=user.user_id,
        )
    if not changed:
        raise AppError(409, "conflict", "This request has already been answered.")


# ---------- lessons ----------

async def report_interaction(
    conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str, payload: ReportInteractionInput
) -> int:
    """Report ongoing tuition. Trial interactions must be created with an actual schedule proposal."""
    enquiry_id, parties = await parties_or_404(conn, user, raw_enquiry_id)
    if payload.interaction_type == "TRIAL_LESSON":
        raise AppError(409, "conflict", "Use trial scheduling to propose a date and time.")
    if parties["status"] not in ("Accepted", "Closed"):
        raise AppError(409, "conflict", "Lessons can be reported only on accepted or closed enquiries.")
    try:
        async with conn.transaction():
            return await tuition_interactions.insert_interaction(
                conn,
                enquiry_id=enquiry_id,
                interaction_type=payload.interaction_type,
                interaction_status=payload.interaction_status,
                reported_by_user_id=user.user_id,
            )
    except UniqueViolation as exc:
        if getattr(exc.diag, "constraint_name", None) == "uq_tuition_interactions_one_per_enquiry":
            raise AppError(409, "duplicate", "An interaction has already been reported for this enquiry.") from exc
        raise


async def _interaction_or_404(conn: AsyncConnection, user: AuthenticatedUser, raw_interaction_id: str) -> dict[str, Any]:
    interaction_id = parse_id_or_404(raw_interaction_id, _LESSON_NOT_FOUND)
    interaction = await tuition_interactions.get_interaction(conn, interaction_id)
    if interaction is None or user.user_id not in (interaction["parent_user_id"], interaction["tutor_user_id"]):
        raise AppError(404, "not_found", _LESSON_NOT_FOUND)
    return interaction


async def propose_trial_schedule(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str, payload: TrialScheduleInput) -> int:
    enquiry_id, parties = await parties_or_404(conn, user, raw_enquiry_id)
    if parties["status"] != "Accepted":
        raise AppError(409, "conflict", "A trial can be scheduled only after the tutor accepts the enquiry.")
    try:
        async with conn.transaction():
            return await tuition_interactions.insert_trial_schedule(conn, enquiry_id=enquiry_id, scheduled_at=payload.scheduled_at, user_id=user.user_id)
    except UniqueViolation as exc:
        if getattr(exc.diag, "constraint_name", None) == "uq_tuition_interactions_one_per_enquiry":
            raise AppError(409, "duplicate", "An interaction has already been reported for this enquiry.") from exc
        raise


async def replace_trial_schedule(conn: AsyncConnection, user: AuthenticatedUser, raw_interaction_id: str, payload: TrialScheduleInput) -> None:
    interaction = await _interaction_or_404(conn, user, raw_interaction_id)
    if interaction["interaction_type"] != "TRIAL_LESSON" or interaction["enquiry_status"] != "Accepted":
        raise AppError(409, "conflict", "Only an unconfirmed trial schedule on an Accepted enquiry can be changed.")
    if interaction["trial_schedule_confirmed_at"] is not None:
        raise AppError(409, "conflict", "A confirmed trial schedule is locked.")
    async with conn.transaction():
        changed = await tuition_interactions.replace_trial_schedule(conn, interaction_id=interaction["interaction_id"], user_id=user.user_id, scheduled_at=payload.scheduled_at)
    if not changed:
        raise AppError(409, "conflict", "The trial schedule changed or was confirmed. Reload and try again.")


async def confirm_trial_schedule(conn: AsyncConnection, user: AuthenticatedUser, raw_interaction_id: str) -> None:
    interaction = await _interaction_or_404(conn, user, raw_interaction_id)
    if interaction["interaction_type"] != "TRIAL_LESSON":
        raise AppError(409, "conflict", "Only a trial schedule can be confirmed here.")
    if interaction["trial_schedule_proposed_by_user_id"] == user.user_id:
        raise AppError(403, "forbidden", "The other participant must confirm the latest schedule.")
    if interaction["trial_schedule_confirmed_at"] is not None:
        raise AppError(409, "conflict", "This trial schedule is already confirmed.")
    async with conn.transaction():
        changed = await tuition_interactions.confirm_trial_schedule(conn, interaction_id=interaction["interaction_id"], user_id=user.user_id)
    if not changed:
        raise AppError(409, "conflict", "The schedule changed or was confirmed. Reload and try again.")


async def record_trial_outcome(conn: AsyncConnection, user: AuthenticatedUser, raw_interaction_id: str, payload: TrialOutcomeInput) -> str:
    interaction = await _interaction_or_404(conn, user, raw_interaction_id)
    if interaction["interaction_type"] != "TRIAL_LESSON" or interaction["trial_schedule_confirmed_at"] is None:
        raise AppError(409, "conflict", "A trial outcome can be recorded only after its schedule is confirmed.")
    if interaction["trial_outcome"] is not None:
        raise AppError(409, "conflict", "The trial outcome has been confirmed and is final.")
    async with conn.transaction():
        result = await tuition_interactions.record_trial_outcome(conn, interaction_id=interaction["interaction_id"], user_id=user.user_id, outcome=payload.outcome)
    if result == "forbidden":
        raise AppError(403, "forbidden", "Only the other participant may confirm or replace the pending outcome.")
    if result in (None, "final"):
        raise AppError(409, "conflict", "The trial outcome changed. Reload before continuing.")
    return result


async def update_interaction_status(
    conn: AsyncConnection, user: AuthenticatedUser, raw_interaction_id: str, payload: UpdateInteractionStatusInput
) -> None:
    """Only the person who reported the lesson may change its status, and only until it is confirmed.

    The database does not restrict who changes the status before confirmation, so this rule lives here.
    """
    interaction = await _interaction_or_404(conn, user, raw_interaction_id)
    if interaction["interaction_type"] == "TRIAL_LESSON":
        raise AppError(409, "conflict", "Trial outcomes require the separate two-party outcome workflow.")
    if interaction["reported_by_user_id"] != user.user_id:
        raise AppError(403, "forbidden", "Only the person who reported this lesson can update it.")
    if interaction["confirmed_by_user_id"] is not None:
        raise AppError(409, "conflict", "A confirmed lesson can no longer change its status.")
    problem = status_problem(interaction["interaction_type"], payload.interaction_status)
    if problem:
        raise AppError(422, "validation", "Request validation failed.", {"interaction_status": problem})
    async with conn.transaction():
        changed = await tuition_interactions.update_interaction_status(
            conn,
            interaction_id=interaction["interaction_id"],
            reported_by_user_id=user.user_id,
            interaction_status=payload.interaction_status,
        )
    if not changed:
        raise AppError(409, "conflict", "A confirmed lesson can no longer change its status.")


async def confirm_interaction(conn: AsyncConnection, user: AuthenticatedUser, raw_interaction_id: str) -> None:
    """The OTHER party of the one who reported the lesson confirms it."""
    interaction = await _interaction_or_404(conn, user, raw_interaction_id)
    if interaction["confirmed_by_user_id"] is not None:
        raise AppError(409, "conflict", "This lesson has already been confirmed.")
    if interaction["reported_by_user_id"] == user.user_id:
        raise AppError(403, "forbidden", "The other party has to confirm this lesson.")
    async with conn.transaction():
        changed = await tuition_interactions.confirm_interaction(
            conn, interaction_id=interaction["interaction_id"], confirmed_by_user_id=user.user_id
        )
    if not changed:
        raise AppError(409, "conflict", "This lesson has already been confirmed.")


async def create_dispute(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str,
                         payload: DisputeCreateInput, settings: Settings,
                         background_tasks: BackgroundTasks | None = None) -> dict[str, Any]:
    return await dispute_service.create_party_case(conn,user,raw_enquiry_id,payload,settings,background_tasks)


async def create_dispute_for_interaction(conn: AsyncConnection,user: AuthenticatedUser,raw_interaction_id: str,
                                         payload: DisputeCreateInput,settings: Settings,
                                         background_tasks: BackgroundTasks | None = None) -> dict[str,Any]:
    interaction=await _interaction_or_404(conn,user,raw_interaction_id)
    data=payload.model_copy(update={"interaction_id":interaction["interaction_id"]})
    return await dispute_service.create_party_case(conn,user,str(interaction["enquiry_id"]),data,settings,background_tasks)


async def my_disputes(conn: AsyncConnection,user: AuthenticatedUser,raw_enquiry_id: str) -> list[dict[str,Any]]:
    return await dispute_service.party_cases(conn,user,raw_enquiry_id)


async def respond_to_dispute(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str,payload: DisputeResponseInput,settings: Settings,
                             background_tasks: BackgroundTasks | None = None) -> None:
    await dispute_service.respond(conn,user,raw_id,payload,settings,background_tasks)


async def appeal_dispute(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str,payload: DisputeAppealInput,settings: Settings,
                         background_tasks: BackgroundTasks | None = None) -> None:
    await dispute_service.appeal(conn,user,raw_id,payload.reason,settings,background_tasks)


async def withdraw_dispute(conn: AsyncConnection,user: AuthenticatedUser,raw_id: str) -> None:
    await dispute_service.withdraw(conn,user,raw_id)


# ---------- reviews ----------

async def write_review(
    conn: AsyncConnection, user: AuthenticatedUser, raw_interaction_id: str, payload: ReviewInput
) -> int:
    """The parent of the enquiry reviews a confirmed lesson. Parent and tutor ids come from the enquiry."""
    interaction = await _interaction_or_404(conn, user, raw_interaction_id)
    if user.user_id != interaction["parent_user_id"]:
        raise AppError(403, "forbidden", "Only the parent of this enquiry can review it.")
    try:
        async with conn.transaction():
            return await reviews.insert_review(
                conn,
                interaction_id=interaction["interaction_id"],
                parent_profile_id=interaction["parent_profile_id"],
                tutor_id=interaction["tutor_id"],
                rating=payload.rating,
                review_text=payload.review_text,
            )
    except UniqueViolation as exc:
        if getattr(exc.diag, "constraint_name", None) == "reviews_interaction_id_key":
            raise AppError(409, "duplicate", "You have already reviewed this lesson.") from exc
        raise
