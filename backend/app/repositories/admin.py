"""SQL for the admin side: three list functions, verification decisions, profile and review moderation records and
publication.

Every statement takes the admin's user id from the service (which takes it from the session). Rules stay in the
database (admin-only functions and triggers, append-only history, the publication gate, the moderation sync triggers).

Concurrency: the connection pool is autocommit and PostgreSQL runs at READ COMMITTED, so "check the state, then insert"
is NOT safe on its own: two admins can both read the old state and both insert. Profile and review moderation
therefore take a row lock first (lock_profile / lock_review, SELECT ... FOR UPDATE) inside the caller's transaction,
read the state under that lock, and only then insert. The second admin waits for the first to commit and then sees the
new state. Verification decisions and publication are single guarded statements (UPDATE ... WHERE status = ...), which
PostgreSQL already re-checks after waiting for a conflicting writer. Lock order is always: tutor_profiles row (or
reviews row) first, then anything the triggers touch.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row

from app.db.connection import require_transaction

# ---------- lists (admin-only database functions; TL403 for anyone else) ----------


async def list_tutor_queue(
    conn: AsyncConnection, *, admin_user_id: int, status: str, limit: int, offset: int
) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT * FROM list_admin_tutor_queue(%s::bigint, %s::text, %s::integer, %s::integer)",
            (admin_user_id, status, limit, offset),
        )
        return await cur.fetchall()


async def list_pending_verifications(
    conn: AsyncConnection, *, admin_user_id: int, limit: int, offset: int
) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT * FROM list_admin_pending_verifications(%s::bigint, %s::integer, %s::integer)",
            (admin_user_id, limit, offset),
        )
        return await cur.fetchall()


async def list_reviews(
    conn: AsyncConnection, *, admin_user_id: int, moderation_status: str | None, limit: int, offset: int
) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT * FROM list_admin_reviews(%s::bigint, %s::text, %s::integer, %s::integer)",
            (admin_user_id, moderation_status, limit, offset),
        )
        return await cur.fetchall()


async def distinct_trial_pairs(conn: AsyncConnection) -> int:
    """Pairs with any recorded trial date, irrespective of rescheduling or later outcome."""
    async with conn.cursor() as cur:
        await cur.execute(
            """SELECT count(*) FROM (
                   SELECT DISTINCT e.parent_profile_id, e.tutor_id
                     FROM tuition_interactions ti JOIN enquiries e USING(enquiry_id)
                    WHERE ti.interaction_type='TRIAL_LESSON' AND ti.trial_scheduled_at IS NOT NULL
                 ) pairs"""
        )
        row = await cur.fetchone()
    return int(row[0])


async def list_tutor_trial_pairs(conn: AsyncConnection, *, limit: int, offset: int) -> list[dict[str, Any]]:
    """Per-tutor count of distinct parents with at least one scheduled trial."""
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT tp.tutor_id,
                      u.full_name AS tutor_name,
                      count(DISTINCT e.parent_profile_id)
                        FILTER (WHERE ti.interaction_id IS NOT NULL) AS distinct_parent_tutor_pairs
                 FROM tutor_profiles tp
                 JOIN users u ON u.user_id = tp.user_id
                 LEFT JOIN enquiries e ON e.tutor_id = tp.tutor_id
                 LEFT JOIN tuition_interactions ti
                   ON ti.enquiry_id = e.enquiry_id
                  AND ti.interaction_type = 'TRIAL_LESSON'
                  AND ti.trial_scheduled_at IS NOT NULL
                GROUP BY tp.tutor_id, u.full_name
                ORDER BY distinct_parent_tutor_pairs DESC, u.full_name, tp.tutor_id
                LIMIT %s OFFSET %s""",
            (limit, offset),
        )
        return await cur.fetchall()


# ---------- verification decision ----------


async def decide_verification(conn: AsyncConnection, *, admin_user_id: int, verification_id: int, status: str) -> bool:
    """Only a PENDING record can be decided (decided records are immutable). False: nothing changed."""
    async with conn.cursor() as cur:
        await cur.execute(
            """
            UPDATE verification_records
               SET status = %s, reviewed_by_admin_id = %s, reviewed_at = now()
             WHERE verification_id = %s AND status = 'pending'
            """,
            (status, admin_user_id, verification_id),
        )
        return cur.rowcount == 1


async def verification_status(conn: AsyncConnection, verification_id: int) -> str | None:
    async with conn.cursor() as cur:
        await cur.execute("SELECT status FROM verification_records WHERE verification_id = %s", (verification_id,))
        row = await cur.fetchone()
    return row[0] if row else None


async def verification_document_row(conn: AsyncConnection, verification_id: int) -> dict[str, Any] | None:
    """The record an admin wants to look at: whose it is, which type, and what its document_reference holds."""
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT tutor_id, verification_type, document_reference FROM verification_records WHERE verification_id = %s",
            (verification_id,),
        )
        return await cur.fetchone()


# ---------- profile moderation and publication ----------


async def lock_profile(conn: AsyncConnection, tutor_id: int) -> dict[str, Any] | None:
    """Locks the tutor's profile row (SELECT ... FOR UPDATE) and returns its state as of the moment the lock was
    granted, or None when there is no such tutor. MUST run inside the caller's transaction: the lock is released at
    commit/rollback, and every later statement in that transaction sees whatever the previous lock holder committed."""
    require_transaction(conn)
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT profile_status, submitted_for_review_at FROM tutor_profiles WHERE tutor_id = %s FOR UPDATE",
            (tutor_id,),
        )
        return await cur.fetchone()


async def profile_decided_since(conn: AsyncConnection, tutor_id: int, submitted_at: Any) -> bool:
    """True when a moderation record exists for the CURRENT review cycle (created at or after the latest submission).
    A separate statement on purpose: it must run after lock_profile so it sees the previous holder's committed row."""
    async with conn.cursor() as cur:
        await cur.execute(
            """
            SELECT EXISTS (SELECT 1 FROM profile_moderation_records
                            WHERE tutor_id = %s AND created_at >= COALESCE(%s::timestamptz, '-infinity'::timestamptz))
            """,
            (tutor_id, submitted_at),
        )
        row = await cur.fetchone()
    return bool(row and row[0])


async def insert_profile_moderation(
    conn: AsyncConnection, *, admin_user_id: int, tutor_id: int, decision: str, reason: str | None
) -> None:
    """Appends a profile_moderation_records row. The caller holds lock_profile's lock and has validated the
    transition. The trigger fn_profile_moderation_sync then moves the status for rejected / changes_requested."""
    require_transaction(conn)
    async with conn.cursor() as cur:
        await cur.execute(
            "INSERT INTO profile_moderation_records "
            "(tutor_id, admin_user_id, decision, reason, created_at) "
            "VALUES (%s, %s, %s, %s, statement_timestamp())",
            (tutor_id, admin_user_id, decision, reason),
        )


async def publish_profile(conn: AsyncConnection, tutor_id: int) -> bool:
    """pending_review -> published. The trigger fn_tutor_profile_guard refuses (check_violation) and lists everything
    that is missing. False: the tutor is not in pending_review (or does not exist)."""
    async with conn.cursor() as cur:
        await cur.execute(
            "UPDATE tutor_profiles SET profile_status = 'published' "
            "WHERE tutor_id = %s AND profile_status = 'pending_review'",
            (tutor_id,),
        )
        return cur.rowcount == 1


async def profile_status(conn: AsyncConnection, tutor_id: int) -> str | None:
    async with conn.cursor() as cur:
        await cur.execute("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor_id,))
        row = await cur.fetchone()
    return row[0] if row else None


# ---------- review moderation ----------


async def lock_review(conn: AsyncConnection, review_id: int) -> str | None:
    """Locks the review row (SELECT ... FOR UPDATE) and returns its moderation_status as of the moment the lock was
    granted, or None when there is no such review. MUST run inside the caller's transaction."""
    require_transaction(conn)
    async with conn.cursor() as cur:
        await cur.execute("SELECT moderation_status FROM reviews WHERE review_id = %s FOR UPDATE", (review_id,))
        row = await cur.fetchone()
    return row[0] if row else None


async def insert_review_moderation(
    conn: AsyncConnection, *, admin_user_id: int, review_id: int, decision: str, reason: str | None
) -> None:
    """Appends a review_moderation_records row. The caller holds lock_review's lock and has checked that the review
    is in the state this decision applies to. The trigger fn_review_moderation_sync changes reviews.moderation_status;
    we never update it."""
    require_transaction(conn)
    async with conn.cursor() as cur:
        await cur.execute(
            "INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (%s, %s, %s, %s)",
            (review_id, admin_user_id, decision, reason),
        )


async def review_moderation_status(conn: AsyncConnection, review_id: int) -> str | None:
    async with conn.cursor() as cur:
        await cur.execute("SELECT moderation_status FROM reviews WHERE review_id = %s", (review_id,))
        row = await cur.fetchone()
    return row[0] if row else None


# ---------- accounts, enquiry overview and disputes ----------
# These three lists read tables directly (there is no admin-only database function for them), so the SERVICE must have
# checked for an ACTIVE admin before calling them. None of them selects email, phone, password_hash, message text,
# student names or document references.


async def list_accounts(
    conn: AsyncConnection, *, role: str | None, account_status: str | None, limit: int, offset: int
) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT user_id, full_name, role, account_status, created_at
                 FROM users
                WHERE (%s::text IS NULL OR role = %s::text)
                  AND (%s::text IS NULL OR account_status = %s::text)
                ORDER BY created_at DESC, user_id DESC
                LIMIT %s OFFSET %s""",
            (role, role, account_status, account_status, limit, offset),
        )
        return await cur.fetchall()


async def lock_active_admins(conn: AsyncConnection) -> list[int]:
    """Locks EVERY active admin's user row (SELECT ... FOR UPDATE, always in user_id order) and returns their ids as of
    the moment the locks were granted. MUST run inside the caller's transaction, and BEFORE lock_account.

    This is what makes the last-active-admin rule safe under concurrency. Two admins who each suspend the other would
    otherwise both pass a check made before the UPDATE and leave nobody active. Every account change takes this same
    lock set first and in the same order, so the second transaction waits, then (READ COMMITTED re-checks the WHERE
    clause after a wait) no longer sees an admin that the first one suspended. It needs no schema change or grant: the
    role already updates users.account_status. Moderation inserts lock one admin row too (fn_require_admin), and none of
    these paths takes a lock in the opposite order, so no cycle is introduced."""
    require_transaction(conn)
    async with conn.cursor() as cur:
        await cur.execute(
            "SELECT user_id FROM users WHERE role = 'admin' AND account_status = 'active' ORDER BY user_id FOR UPDATE"
        )
        return [int(row[0]) for row in await cur.fetchall()]


async def lock_account(conn: AsyncConnection, user_id: int) -> dict[str, Any] | None:
    """Locks the user row (SELECT ... FOR UPDATE) and returns its role and account_status as of the moment the lock was
    granted, or None when there is no such user. MUST run inside the caller's transaction."""
    require_transaction(conn)
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute("SELECT role, account_status FROM users WHERE user_id = %s FOR UPDATE", (user_id,))
        return await cur.fetchone()


async def update_account_status(conn: AsyncConnection, *, user_id: int, account_status: str) -> bool:
    """Changes ONLY account_status. The caller holds lock_account's lock and has validated the change."""
    require_transaction(conn)
    async with conn.cursor() as cur:
        await cur.execute("UPDATE users SET account_status = %s WHERE user_id = %s", (account_status, user_id))
        return cur.rowcount == 1


async def list_enquiries(conn: AsyncConnection, *, status: str | None, limit: int, offset: int) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT e.enquiry_id,
                      e.status,
                      e.created_at,
                      e.updated_at,
                      e.tutor_id,
                      tu.full_name AS tutor_name,
                      pu.full_name AS parent_name,
                      COALESCE((SELECT array_agg(s.subject_name ORDER BY s.subject_name)
                                  FROM enquiry_subjects es JOIN subjects s ON s.subject_id = es.subject_id
                                 WHERE es.enquiry_id = e.enquiry_id), ARRAY[]::varchar[]) AS subjects,
                      EXISTS (SELECT 1 FROM enquiry_cancellation_requests c
                               WHERE c.enquiry_id = e.enquiry_id AND c.status = 'Pending') AS pending_cancellation
                 FROM enquiries e
                 JOIN parent_profiles pp ON pp.parent_profile_id = e.parent_profile_id
                 JOIN users pu ON pu.user_id = pp.user_id
                 JOIN tutor_profiles tp ON tp.tutor_id = e.tutor_id
                 JOIN users tu ON tu.user_id = tp.user_id
                WHERE (%s::text IS NULL OR e.status = %s::text)
                ORDER BY e.updated_at DESC, e.enquiry_id DESC
                LIMIT %s OFFSET %s""",
            (status, status, limit, offset),
        )
        return await cur.fetchall()


async def list_disputes(conn: AsyncConnection, *, dispute_status: str, limit: int, offset: int) -> list[dict[str, Any]]:
    """Read-only: lessons whose dispute_status equals the filter ('Disputed' or 'Resolved'). Nothing here changes a dispute."""
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT ti.interaction_id,
                      ti.enquiry_id,
                      ti.interaction_type,
                      ti.interaction_status,
                      ti.dispute_status,
                      e.tutor_id,
                      tu.full_name AS tutor_name,
                      pu.full_name AS parent_name,
                      ti.reported_at,
                      ti.confirmed_at
                 FROM tuition_interactions ti
                 JOIN enquiries e ON e.enquiry_id = ti.enquiry_id
                 JOIN parent_profiles pp ON pp.parent_profile_id = e.parent_profile_id
                 JOIN users pu ON pu.user_id = pp.user_id
                 JOIN tutor_profiles tp ON tp.tutor_id = e.tutor_id
                 JOIN users tu ON tu.user_id = tp.user_id
                WHERE ti.dispute_status = %s
                ORDER BY ti.reported_at DESC, ti.interaction_id DESC
                LIMIT %s OFFSET %s""",
            (dispute_status, limit, offset),
        )
        return await cur.fetchall()
