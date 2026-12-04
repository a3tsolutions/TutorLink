"""What a tutor lists: fee options, weekly availability and verification documents.

The database triggers enforce the rules (a fee needs a matching offering and an offered teaching mode, slots may not
overlap, decided verification records are immutable). This module adds WHO is asking: tutor_id always comes from the
session, and an id that belongs to someone else is "not found". Raw trigger texts that carry ids are turned into
field errors the form can show.
"""
import asyncio
import logging
from typing import Any

from psycopg import AsyncConnection
from psycopg.errors import CheckViolation, ExclusionViolation, ForeignKeyViolation

from app.core import documents
from app.core.errors import AppError
from app.core.storage import DocumentStorage, StorageError, StorageNotConfiguredError
from app.repositories import tutor_listing
from app.schemas.common import parse_id_or_404
from app.schemas.tutor import FeeOptionActiveInput, FeeOptionInput, SlotInput, SlotRetireInput, VerificationInput
from app.services.auth_service import AuthenticatedUser
from app.services.tutor_service import tutor_id_of

logger = logging.getLogger(__name__)
_CLEANUP_TIMEOUT_SECONDS = 5.0

_FEE_NOT_FOUND = "That fee option was not found."
_SLOT_NOT_FOUND = "That time slot was not found."

_CHECK_FIELDS = {
    "tutor_fee_options_amount_inr_check": ("amount_inr", "Fee must be more than ₹0."),
    "tutor_fee_options_fee_unit_check": ("fee_unit", "Choose a valid fee unit."),
    "tutor_fee_options_teaching_mode_check": ("teaching_mode", "Choose a valid way of teaching."),
}


def _validation(field: str, message: str) -> AppError:
    return AppError(422, "validation", "Request validation failed.", {field: message})


def _fee_rule_error(exc: CheckViolation) -> AppError:
    """fn_fee_option_check raises 'Tutor N does not teach subject M' / 'Tutor N does not offer X tuition'."""
    diag = getattr(exc, "diag", None)
    constraint = getattr(diag, "constraint_name", None)
    if constraint in _CHECK_FIELDS:
        return _validation(*_CHECK_FIELDS[constraint])
    text = getattr(diag, "message_primary", None) or ""
    if "does not teach subject" in text:
        return _validation("subject_id", "Add this subject to your teaching offerings first.")
    if "does not offer" in text:
        return _validation("teaching_mode", "Turn on this way of teaching in your profile first.")
    return AppError(422, "business_rule", "A database rule prevented this operation.")


# ---------- fee options ----------

async def add_fee_option(conn: AsyncConnection, user: AuthenticatedUser, payload: FeeOptionInput) -> dict[str, Any]:
    tutor_id = tutor_id_of(user)
    try:
        async with conn.transaction():
            return await tutor_listing.insert_fee_option(
                conn,
                tutor_id=tutor_id,
                subject_id=payload.subject_id,
                teaching_mode=payload.teaching_mode,
                amount_inr=payload.amount_inr,
                fee_unit=payload.fee_unit,
            )
    except CheckViolation as exc:
        raise _fee_rule_error(exc) from exc
    except ForeignKeyViolation as exc:
        raise _validation("subject_id", "Choose a valid subject.") from exc


async def set_fee_option_active(
    conn: AsyncConnection, user: AuthenticatedUser, raw_fee_option_id: str, payload: FeeOptionActiveInput
) -> None:
    tutor_id = tutor_id_of(user)
    fee_option_id = parse_id_or_404(raw_fee_option_id, _FEE_NOT_FOUND)
    try:
        async with conn.transaction():
            found = await tutor_listing.set_fee_option_active(
                conn, tutor_id=tutor_id, fee_option_id=fee_option_id, is_active=payload.is_active
            )
    except CheckViolation as exc:  # turning a fee back on re-runs the same checks
        raise _fee_rule_error(exc) from exc
    if not found:
        raise AppError(404, "not_found", _FEE_NOT_FOUND)


# ---------- availability ----------

async def add_slot(conn: AsyncConnection, user: AuthenticatedUser, payload: SlotInput) -> dict[str, Any]:
    tutor_id = tutor_id_of(user)
    try:
        async with conn.transaction():
            return await tutor_listing.insert_slot(
                conn,
                tutor_id=tutor_id,
                day_of_week=payload.day_of_week,
                start_time=payload.start_time,
                end_time=payload.end_time,
            )
    except ExclusionViolation as exc:
        raise AppError(
            409, "overlap", "This overlaps a time slot you already have.", {"start_time": "This overlaps a time slot you already have."}
        ) from exc


async def retire_slot(conn: AsyncConnection, user: AuthenticatedUser, raw_availability_id: str, payload: SlotRetireInput) -> None:
    tutor_id = tutor_id_of(user)
    availability_id = parse_id_or_404(raw_availability_id, _SLOT_NOT_FOUND)
    async with conn.transaction():
        found = await tutor_listing.retire_slot(conn, tutor_id=tutor_id, availability_id=availability_id)
    if not found:
        raise AppError(404, "not_found", _SLOT_NOT_FOUND)


# ---------- verification documents ----------

def _blocked(latest: str | None) -> AppError:
    """A new document is refused while the latest one of its type is approved or still waiting for review."""
    if latest == "approved":
        return AppError(409, "conflict", "This document is already approved.")
    return AppError(409, "conflict", "A document of this type is already waiting for review.")


async def submit_verification(conn: AsyncConnection, user: AuthenticatedUser, payload: VerificationInput) -> None:
    """A new document is accepted only when there is none yet or the latest one was rejected."""
    tutor_id = tutor_id_of(user)
    async with conn.transaction():
        added = await tutor_listing.insert_verification_if_allowed(
            conn,
            tutor_id=tutor_id,
            verification_type=payload.verification_type,
            document_reference=payload.document_reference,
        )
        if added:
            return
        latest = await tutor_listing.latest_verification_status(conn, tutor_id, payload.verification_type)
    raise _blocked(latest)


def _file_error(message: str) -> AppError:
    # The sentence is readable on its own: the browser shows the top-level message in a toast.
    return AppError(422, "validation", message, {"file": message})


def too_large_message(limit: int) -> str:
    return f"This file is too large. Upload a file of up to {limit / 1_000_000:g} MB."


async def _discard(storage: DocumentStorage, key: str) -> None:
    """Make one bounded best-effort delete; cleanup must never replace the original outcome."""
    try:
        await asyncio.wait_for(storage.delete(key), timeout=_CLEANUP_TIMEOUT_SECONDS)
    except BaseException:
        # Includes timeout and cancellation. Keep the original upload/database error or cancellation.
        logger.warning("Could not remove an unused verification upload")


async def upload_verification_document(
    conn: AsyncConnection,
    storage: DocumentStorage,
    user: AuthenticatedUser,
    *,
    verification_type: str,
    data: bytes,
    max_bytes: int,
) -> None:
    """Stores a signature-validated file in private quarantine and records it for admin review.

    Validation establishes only the allowed file type and signature. It does not establish that the file is malware-free.
    The private bucket is inaccessible to public users; only the admin document route can mint a short-lived URL."""
    tutor_id = tutor_id_of(user)
    if not data:
        raise _file_error("This file is empty. Choose a PDF, JPG or PNG file.")
    if len(data) > max_bytes:
        raise _file_error(too_large_message(max_bytes))
    kind = documents.sniff_kind(data)
    if kind is None:
        raise _file_error("Upload a PDF, JPG or PNG file.")

    latest = await tutor_listing.latest_verification_status(conn, tutor_id, verification_type)
    if latest in ("pending", "approved"):
        raise _blocked(latest)

    key = documents.new_key(tutor_id, verification_type, kind)
    try:
        await storage.put(key, data, kind.content_type)
    except BaseException as exc:
        # A timed-out PUT may have succeeded remotely. The random key is not in the database yet, so it is safe to
        # make one bounded delete attempt before returning the original failure.
        if not isinstance(exc, StorageNotConfiguredError):
            await _discard(storage, key)
        if isinstance(exc, StorageNotConfiguredError):
            logger.error("Verification upload refused: %s", exc)
            raise AppError(503, "storage_unavailable", "Document upload is not available right now.") from exc
        if isinstance(exc, StorageError):
            logger.error("Verification upload could not be stored: %s", exc)
            raise AppError(502, "storage_unavailable", "The file could not be stored. Please try again in a moment.") from exc
        raise

    insert_returned = False
    try:
        async with conn.transaction():
            added = await tutor_listing.insert_verification_if_allowed(
                conn, tutor_id=tutor_id, verification_type=verification_type, document_reference=key
            )
            insert_returned = True
    except BaseException:
        if not insert_returned:
            await _discard(storage, key)
        # If INSERT returned and transaction exit failed/cancelled, commit outcome can be ambiguous. Retain the object
        # rather than risk deleting a file referenced by a committed row; reconciliation may be needed for an orphan.
        raise
    if added:
        return
    # Someone (another tab, a double click) got a document in between the check above and the insert.
    await _discard(storage, key)
    raise _blocked(await tutor_listing.latest_verification_status(conn, tutor_id, verification_type))
