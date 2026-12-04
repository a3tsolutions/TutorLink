"""SQL for what a tutor lists: fee options (tutor_fee_options), weekly slots (tutor_availability) and verification
documents (verification_records, append-only).

Every statement is bound to a tutor_id that the service takes from the session. Rules (a fee needs a matching
offering and teaching mode, slots may not overlap, decided verification records are immutable) stay in the database
triggers and constraints.
"""
from datetime import time
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row

from app.db.connection import require_transaction

# ---------- fee options ----------

_FEE_COLUMNS = "fo.fee_option_id, fo.subject_id, s.subject_name, fo.teaching_mode, fo.amount_inr, fo.fee_unit, fo.is_active"


async def insert_fee_option(
    conn: AsyncConnection, *, tutor_id: int, subject_id: int, teaching_mode: str, amount_inr: Any, fee_unit: str
) -> dict[str, Any]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            f"""
            WITH ins AS (
                INSERT INTO tutor_fee_options (tutor_id, subject_id, teaching_mode, amount_inr, fee_unit)
                VALUES (%s, %s, %s, %s, %s)
                RETURNING fee_option_id, subject_id, teaching_mode, amount_inr, fee_unit, is_active
            )
            SELECT {_FEE_COLUMNS} FROM ins fo JOIN subjects s ON s.subject_id = fo.subject_id
            """,
            (tutor_id, subject_id, teaching_mode, amount_inr, fee_unit),
        )
        row = await cur.fetchone()
    assert row is not None
    return row


async def set_fee_option_active(conn: AsyncConnection, *, tutor_id: int, fee_option_id: int, is_active: bool) -> bool:
    """False when the fee option does not exist or belongs to another tutor."""
    async with conn.cursor() as cur:
        await cur.execute(
            "UPDATE tutor_fee_options SET is_active = %s WHERE fee_option_id = %s AND tutor_id = %s",
            (is_active, fee_option_id, tutor_id),
        )
        return cur.rowcount == 1


# ---------- availability ----------

async def insert_slot(conn: AsyncConnection, *, tutor_id: int, day_of_week: int, start_time: time, end_time: time) -> dict[str, Any]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """
            INSERT INTO tutor_availability (tutor_id, day_of_week, start_time, end_time)
            VALUES (%s, %s, %s, %s)
            RETURNING availability_id, day_of_week, start_time, end_time, is_active
            """,
            (tutor_id, day_of_week, start_time, end_time),
        )
        row = await cur.fetchone()
    assert row is not None
    return row


async def retire_slot(conn: AsyncConnection, *, tutor_id: int, availability_id: int) -> bool:
    """Sets is_active = false. False when the slot does not exist or belongs to another tutor."""
    async with conn.cursor() as cur:
        await cur.execute(
            "UPDATE tutor_availability SET is_active = false WHERE availability_id = %s AND tutor_id = %s",
            (availability_id, tutor_id),
        )
        return cur.rowcount == 1


# ---------- verification documents ----------

async def insert_verification_if_allowed(
    conn: AsyncConnection, *, tutor_id: int, verification_type: str, document_reference: str
) -> bool:
    """Adds a pending record unless the LATEST record of this type is already pending or approved. Returns whether a
    row was added. MUST run inside the caller's transaction.

    A single INSERT ... SELECT is not enough: under READ COMMITTED two concurrent submissions both read "no pending
    record" and both insert. The tutor's profile row is therefore locked first (SELECT ... FOR UPDATE); the second
    submission waits, then its INSERT ... SELECT runs on a fresh snapshot and sees the first one's pending record. The
    same tutor_profiles lock is the first lock taken by profile moderation, so the lock order is consistent."""
    require_transaction(conn)
    async with conn.cursor() as cur:
        await cur.execute("SELECT 1 FROM tutor_profiles WHERE tutor_id = %s FOR UPDATE", (tutor_id,))
        await cur.execute(
            """
            INSERT INTO verification_records (tutor_id, verification_type, document_reference)
            SELECT %(t)s::bigint, %(v)s::varchar, %(d)s::text
             WHERE COALESCE((SELECT status FROM verification_records
                              WHERE tutor_id = %(t)s::bigint AND verification_type = %(v)s::varchar
                              ORDER BY verification_id DESC LIMIT 1), 'rejected') = 'rejected'
            """,
            {"t": tutor_id, "v": verification_type, "d": document_reference},
        )
        return cur.rowcount == 1


async def latest_verification_status(conn: AsyncConnection, tutor_id: int, verification_type: str) -> str | None:
    async with conn.cursor() as cur:
        await cur.execute(
            "SELECT status FROM verification_records WHERE tutor_id = %s AND verification_type = %s "
            "ORDER BY verification_id DESC LIMIT 1",
            (tutor_id, verification_type),
        )
        row = await cur.fetchone()
    return row[0] if row else None
