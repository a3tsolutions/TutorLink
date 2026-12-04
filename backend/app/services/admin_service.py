"""Admin actions: queues, document decisions, profile moderation, publication and review moderation.

The database enforces the rules (admin-only functions, append-only history, the publication gate that lists what is
missing, the moderation sync triggers). This module adds what it cannot know: the admin id ALWAYS comes from the
session, a bad or unknown id is 404, an action that no longer applies (someone decided first) is 409, and a reason
is required where the rules say so (422 on `reason`).
"""
import logging
from typing import Any

from psycopg import AsyncConnection

from app.core import documents
from app.core.errors import AppError
from app.core.storage import DocumentStorage, FileMissingError, StorageError, StorageNotConfiguredError
from app.repositories import admin
from app.schemas.admin import (
    AccountStatusInput,
    AdminAccountQuery,
    AdminDisputeQuery,
    AdminEnquiryQuery,
    AdminPageQuery,
    AdminQueueQuery,
    AdminReviewQuery,
    ProfileModerationInput,
    ReviewModerationInput,
    VerificationDecisionInput,
)
from app.schemas.common import parse_id_or_404
from app.services.auth_service import AuthenticatedUser

logger = logging.getLogger(__name__)

_VERIFICATION_NOT_FOUND = "That document was not found."
_TUTOR_NOT_FOUND = "That tutor was not found."
_REVIEW_NOT_FOUND = "That review was not found."
_ACCOUNT_NOT_FOUND = "That account was not found."
_INACTIVE_ADMIN = "Your account is suspended, so this information is unavailable."

# Which profile statuses a decision may be recorded in. The sync trigger only moves pending_review / published
# profiles, so a decision on a draft, rejected or changes_requested profile would be a stray history row.
_PROFILE_DECISION_FROM: dict[str, list[str]] = {
    "approved": ["pending_review"],
    "rejected": ["pending_review", "published"],
    "changes_requested": ["pending_review", "published"],
}
_REASON_REQUIRED_PROFILE = {"rejected": "Give the tutor a reason for rejecting the profile.",
                            "changes_requested": "Tell the tutor what to change."}


def _need_reason(message: str) -> AppError:
    return AppError(422, "validation", "Request validation failed.", {"reason": message})


# ---------- lists ----------


async def tutor_queue(conn: AsyncConnection, user: AuthenticatedUser, query: AdminQueueQuery) -> list[dict[str, Any]]:
    return await admin.list_tutor_queue(
        conn, admin_user_id=user.user_id, status=query.status, limit=query.limit, offset=query.offset
    )


async def pending_verifications(
    conn: AsyncConnection, user: AuthenticatedUser, query: AdminPageQuery
) -> list[dict[str, Any]]:
    return await admin.list_pending_verifications(
        conn, admin_user_id=user.user_id, limit=query.limit, offset=query.offset
    )


async def reviews(conn: AsyncConnection, user: AuthenticatedUser, query: AdminReviewQuery) -> list[dict[str, Any]]:
    return await admin.list_reviews(
        conn,
        admin_user_id=user.user_id,
        moderation_status=query.moderation_status,
        limit=query.limit,
        offset=query.offset,
    )


async def trial_pair_count(conn: AsyncConnection, user: AuthenticatedUser) -> int:
    if not user.is_active:
        raise AppError(403, "forbidden", "Your account is suspended, so this information is unavailable.")
    return await admin.distinct_trial_pairs(conn)


async def tutor_trial_pairs(conn: AsyncConnection, user: AuthenticatedUser, query: AdminPageQuery) -> list[dict[str, Any]]:
    if not user.is_active:
        raise AppError(403, "forbidden", "Your account is suspended, so this information is unavailable.")
    return await admin.list_tutor_trial_pairs(conn, limit=query.limit, offset=query.offset)


# ---------- verification documents ----------


SIGNED_DOCUMENT_URL_TTL_SECONDS = 60


async def verification_document_url(
    conn: AsyncConnection, storage: DocumentStorage, user: AuthenticatedUser, raw_id: str
) -> dict[str, Any]:
    """Create a brief, admin-authorized viewing link for one stored verification document.

    The reference must be a file this app stored, and it must belong to THIS record's tutor and type. The bucket stays
    private; the URL is only minted after this admin and record check and expires after one minute."""
    verification_id = parse_id_or_404(raw_id, _VERIFICATION_NOT_FOUND)
    row = await admin.verification_document_row(conn, verification_id)
    if row is None:
        raise AppError(404, "not_found", _VERIFICATION_NOT_FOUND)
    stored = documents.parse_key(row["document_reference"])
    if stored is None or stored.tutor_id != row["tutor_id"] or stored.verification_type != row["verification_type"]:
        raise AppError(404, "not_found", "No uploaded file is attached to this document.")
    try:
        url = await storage.create_signed_url(stored.key, SIGNED_DOCUMENT_URL_TTL_SECONDS)
    except FileMissingError as exc:
        logger.error("Verification %s points at a missing stored file", verification_id)
        raise AppError(404, "not_found", "The uploaded file could not be found.") from exc
    except StorageNotConfiguredError as exc:
        logger.error("Verification file requested but storage is not configured: %s", exc)
        raise AppError(503, "storage_unavailable", "Document storage is not available right now.") from exc
    except StorageError as exc:
        logger.error("Verification file could not be read: %s", exc)
        raise AppError(502, "storage_unavailable", "The file could not be loaded. Please try again in a moment.") from exc
    logger.info("Admin %s viewed verification document %s", user.user_id, verification_id)
    return {"url": url, "expires_in": SIGNED_DOCUMENT_URL_TTL_SECONDS}


async def decide_verification(
    conn: AsyncConnection, user: AuthenticatedUser, raw_id: str, payload: VerificationDecisionInput
) -> None:
    verification_id = parse_id_or_404(raw_id, _VERIFICATION_NOT_FOUND)
    async with conn.transaction():
        changed = await admin.decide_verification(
            conn, admin_user_id=user.user_id, verification_id=verification_id, status=payload.status
        )
        if changed:
            return
        current = await admin.verification_status(conn, verification_id)
    if current is None:
        raise AppError(404, "not_found", _VERIFICATION_NOT_FOUND)
    raise AppError(409, "conflict", f"This document was already {current}. Reload the list to see the latest state.")


# ---------- tutor profiles ----------


async def moderate_profile(
    conn: AsyncConnection, user: AuthenticatedUser, raw_tutor_id: str, payload: ProfileModerationInput
) -> None:
    tutor_id = parse_id_or_404(raw_tutor_id, _TUTOR_NOT_FOUND)
    if payload.decision in _REASON_REQUIRED_PROFILE and not payload.reason:
        raise _need_reason(_REASON_REQUIRED_PROFILE[payload.decision])
    # Lock the profile row first, read the state under the lock, then decide. Two admins acting at once are
    # serialised here: the second one waits for the first to commit and then sees the new state (409).
    async with conn.transaction():
        locked = await admin.lock_profile(conn, tutor_id)
        if locked is None:
            raise AppError(404, "not_found", _TUTOR_NOT_FOUND)
        current = locked["profile_status"]
        if current not in _PROFILE_DECISION_FROM[payload.decision]:
            raise AppError(
                409, "conflict", f"A profile that is {current.replace('_', ' ')} cannot be given this decision right now."
            )
        # At most ONE APPROVAL per review cycle (a repeat approval is a duplicate history row; an approved profile only
        # needs publishing). Rejecting or requesting changes after an approval stays possible (the admin withdraws it);
        # those decisions change the status, which is what stops a second concurrent one, also for a published profile
        # that is taken down. Decision timestamps are assigned by the INSERT statement after this lock is acquired,
        # matching the publication gate while avoiding a stale transaction-start time after waiting on the lock.
        if (
            payload.decision == "approved"
            and current == "pending_review"
            and await admin.profile_decided_since(conn, tutor_id, locked["submitted_for_review_at"])
        ):
            raise AppError(
                409,
                "conflict",
                "This submission already has an admin decision. Reload the list to see it; an approved profile "
                "only needs to be published.",
            )
        await admin.insert_profile_moderation(
            conn, admin_user_id=user.user_id, tutor_id=tutor_id, decision=payload.decision, reason=payload.reason
        )


async def publish_profile(conn: AsyncConnection, user: AuthenticatedUser, raw_tutor_id: str) -> None:
    """The caller must be an admin (the route guard); the database refuses publication when anything is missing and
    its message names what, which the global handler shows as written."""
    tutor_id = parse_id_or_404(raw_tutor_id, _TUTOR_NOT_FOUND)
    async with conn.transaction():
        changed = await admin.publish_profile(conn, tutor_id)
        if changed:
            return
        current = await admin.profile_status(conn, tutor_id)
    if current is None:
        raise AppError(404, "not_found", _TUTOR_NOT_FOUND)
    raise AppError(409, "conflict", f"Only a profile waiting for review can be published (this one is {current.replace('_', ' ')}).")


# ---------- reviews ----------


async def moderate_review(
    conn: AsyncConnection, user: AuthenticatedUser, raw_review_id: str, payload: ReviewModerationInput
) -> None:
    review_id = parse_id_or_404(raw_review_id, _REVIEW_NOT_FOUND)
    if payload.decision == "hide" and not payload.reason:
        raise _need_reason("Give a reason for hiding this review.")
    from_status = "visible" if payload.decision == "hide" else "hidden"
    async with conn.transaction():
        current = await admin.lock_review(conn, review_id)  # serialises concurrent hide/restore of this review
        if current is None:
            raise AppError(404, "not_found", _REVIEW_NOT_FOUND)
        if current != from_status:
            raise AppError(409, "conflict", f"This review is already {current}. Reload the list to see the latest state.")
        await admin.insert_review_moderation(
            conn, admin_user_id=user.user_id, review_id=review_id, decision=payload.decision, reason=payload.reason
        )


# ---------- accounts, enquiry overview and disputes ----------


def _require_active_admin(user: AuthenticatedUser) -> None:
    """These lists read tables directly instead of through an admin-only database function, so the active-admin rule is
    enforced here (the route guard already requires the admin role)."""
    if not user.is_active:
        raise AppError(403, "forbidden", _INACTIVE_ADMIN)


async def accounts(conn: AsyncConnection, user: AuthenticatedUser, query: AdminAccountQuery) -> list[dict[str, Any]]:
    _require_active_admin(user)
    return await admin.list_accounts(
        conn, role=query.role, account_status=query.account_status, limit=query.limit, offset=query.offset
    )


async def set_account_status(
    conn: AsyncConnection, user: AuthenticatedUser, raw_user_id: str, payload: AccountStatusInput
) -> None:
    """Suspend or reactivate an account.

    Refused: your own account (an admin must not lock themselves out), and suspending the LAST ACTIVE ADMIN. Any other
    admin account may be suspended or reactivated by an active admin.

    Concurrency: the pool is autocommit at READ COMMITTED, so a count taken before the UPDATE is not enough (two admins
    suspending each other would both pass it). The transaction first locks every active admin row in a fixed order
    (lock_active_admins), then the target row, and only then decides, so a second change waits and then sees the
    first one's result. The route guard checked that the caller was active when the request started; that can be stale
    by the time the lock is granted, so the caller must still be in the locked active set (403 otherwise).
    """
    target_id = parse_id_or_404(raw_user_id, _ACCOUNT_NOT_FOUND)
    if target_id == user.user_id:
        raise AppError(403, "forbidden", "You cannot change the status of your own account.")
    async with conn.transaction():
        active_admins = await admin.lock_active_admins(conn)
        current = await admin.lock_account(conn, target_id)
        if current is None:
            raise AppError(404, "not_found", _ACCOUNT_NOT_FOUND)
        if current["account_status"] == payload.account_status:
            raise AppError(
                409, "conflict", f"This account is already {current['account_status']}. Reload the list to see the latest state."
            )
        if (
            payload.account_status == "suspended"
            and current["role"] == "admin"
            and not any(admin_id != target_id for admin_id in active_admins)
        ):
            raise AppError(409, "conflict", "This is the last active admin account, so it cannot be suspended.")
        if user.user_id not in active_admins:
            raise AppError(403, "forbidden", _INACTIVE_ADMIN)
        await admin.update_account_status(conn, user_id=target_id, account_status=payload.account_status)
    logger.info("Admin %s set account %s to %s", user.user_id, target_id, payload.account_status)


async def enquiries(conn: AsyncConnection, user: AuthenticatedUser, query: AdminEnquiryQuery) -> list[dict[str, Any]]:
    _require_active_admin(user)
    return await admin.list_enquiries(conn, status=query.status, limit=query.limit, offset=query.offset)


async def disputes(conn: AsyncConnection, user: AuthenticatedUser, query: AdminDisputeQuery) -> list[dict[str, Any]]:
    """Read-only. No action resolves a dispute: the database lists the states but gives no rule for who may move one."""
    _require_active_admin(user)
    return await admin.list_disputes(conn, dispute_status=query.dispute_status, limit=query.limit, offset=query.offset)
