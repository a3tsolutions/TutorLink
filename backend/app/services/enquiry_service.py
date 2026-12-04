"""Enquiries: inbox, thread, create, respond, withdraw, close.

The database triggers enforce the state machine (allowed status changes, only a Pending enquiry can be
accepted, subjects the tutor teaches, published tutors only). This module adds what the database cannot know:
WHO is asking. Every enquiry id from the browser is checked against the signed-in user's own parent or tutor
role before anything is changed, and a person who is not a party to an enquiry always gets 404.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.errors import ForeignKeyViolation, UniqueViolation

from app.core.errors import AppError
from app.repositories import enquiries
from app.schemas.common import parse_id_or_404
from app.schemas.enquiries import CreateEnquiryInput, InboxQuery, RespondInput
from app.services.auth_service import AuthenticatedUser
from app.services.parent_service import parent_profile_id_of

_NOT_FOUND = "That enquiry was not found."


async def inbox(conn: AsyncConnection, user: AuthenticatedUser, query: InboxQuery) -> list[dict[str, Any]]:
    return await enquiries.list_my_enquiries(
        conn, user_id=user.user_id, status=query.status, limit=query.limit, offset=query.offset
    )


async def thread(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str) -> dict[str, Any]:
    enquiry_id = parse_id_or_404(raw_enquiry_id, _NOT_FOUND)
    return await enquiries.get_enquiry_thread(conn, user_id=user.user_id, enquiry_id=enquiry_id)


async def create(conn: AsyncConnection, user: AuthenticatedUser, payload: CreateEnquiryInput) -> int:
    parent_id = parent_profile_id_of(user)
    try:
        async with conn.transaction():
            enquiry_id = await enquiries.insert_enquiry(
                conn,
                parent_profile_id=parent_id,
                student_id=payload.student_id,
                tutor_id=payload.tutor_id,
                message=payload.message,
            )
            await enquiries.insert_enquiry_subjects(conn, enquiry_id, payload.subject_ids)
    except UniqueViolation as exc:
        if getattr(exc.diag, "constraint_name", None) == "uq_enquiry_active_pair":
            raise AppError(
                409,
                "duplicate",
                "You already have an active enquiry with this tutor. Withdraw it or wait for a reply first.",
            ) from exc
        raise
    except ForeignKeyViolation as exc:
        name = getattr(exc.diag, "constraint_name", None)
        if name == "fk_enquiry_student_owner":
            raise AppError(
                422, "validation", "Request validation failed.", {"student_id": "Choose one of your own students."}
            ) from exc
        if name == "enquiry_subjects_subject_id_fkey":
            raise AppError(
                422, "validation", "Request validation failed.", {"subject_ids": "One of the subjects is not valid."}
            ) from exc
        raise
    return enquiry_id


async def parties_or_404(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str) -> tuple[int, dict[str, Any]]:
    """The enquiry's status and people, but only for its own parent or tutor. Anyone else gets 404, never 403."""
    enquiry_id = parse_id_or_404(raw_enquiry_id, _NOT_FOUND)
    parties = await enquiries.get_enquiry_parties(conn, enquiry_id)
    if parties is None or user.user_id not in (parties["parent_user_id"], parties["tutor_user_id"]):
        raise AppError(404, "not_found", _NOT_FOUND)
    return enquiry_id, parties


async def respond(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str, payload: RespondInput) -> None:
    enquiry_id, parties = await parties_or_404(conn, user, raw_enquiry_id)
    if payload.response_type == "Message":
        if payload.response_text is None:
            raise AppError(422, "validation", "Request validation failed.", {"response_text": "Write a message."})
        # Messaging opens when the tutor accepts. Until then the parent's first message and the tutor's note with the
        # accept or decline are the whole conversation. (The database would allow Pending messages; this is a product rule.)
        if parties["status"] != "Accepted":
            raise AppError(409, "conflict", "Messaging opens once the tutor accepts the enquiry.")
    elif user.user_id != parties["tutor_user_id"]:
        raise AppError(403, "forbidden", "Only the tutor can accept or decline an enquiry.")
    async with conn.transaction():
        await enquiries.insert_enquiry_response(
            conn,
            enquiry_id=enquiry_id,
            responder_user_id=user.user_id,
            response_type=payload.response_type,
            response_text=payload.response_text,
        )


async def withdraw(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str) -> None:
    enquiry_id, parties = await parties_or_404(conn, user, raw_enquiry_id)
    if user.user_id != parties["parent_user_id"]:
        raise AppError(403, "forbidden", "Only the parent can withdraw an enquiry.")
    message = "Only a pending enquiry can be withdrawn."
    if parties["status"] != "Pending":
        raise AppError(409, "conflict", message)
    async with conn.transaction():
        changed = await enquiries.set_status_if(conn, enquiry_id=enquiry_id, from_status="Pending", to_status="Cancelled")
    if not changed:
        raise AppError(409, "conflict", message)


async def close(conn: AsyncConnection, user: AuthenticatedUser, raw_enquiry_id: str) -> None:
    """Either the parent or the tutor may close an Accepted enquiry."""
    enquiry_id, parties = await parties_or_404(conn, user, raw_enquiry_id)
    message = "Only an accepted enquiry can be closed."
    if parties["status"] != "Accepted":
        raise AppError(409, "conflict", message)
    async with conn.transaction():
        changed = await enquiries.set_status_if(conn, enquiry_id=enquiry_id, from_status="Accepted", to_status="Closed")
    if not changed:
        raise AppError(409, "conflict", message)
