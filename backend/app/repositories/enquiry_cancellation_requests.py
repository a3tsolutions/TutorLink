"""SQL for enquiry_cancellation_requests.

The database decides whether a request is allowed (Accepted enquiry only, one pending request per enquiry,
the answer must come from the other party) and cancels the enquiry when a request is confirmed. This module
only runs the statements; the service decides who may ask.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row


async def get_cancellation_request(conn: AsyncConnection, cancellation_request_id: int) -> dict[str, Any] | None:
    """The request with its enquiry's status and both parties' user ids, or None when it does not exist."""
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """
            SELECT c.cancellation_request_id, c.enquiry_id, c.requested_by_user_id, c.status,
                   e.status AS enquiry_status, pp.user_id AS parent_user_id, tp.user_id AS tutor_user_id
              FROM enquiry_cancellation_requests c
              JOIN enquiries e ON e.enquiry_id = c.enquiry_id
              JOIN parent_profiles pp ON pp.parent_profile_id = e.parent_profile_id
              JOIN tutor_profiles tp ON tp.tutor_id = e.tutor_id
             WHERE c.cancellation_request_id = %s
            """,
            (cancellation_request_id,),
        )
        return await cur.fetchone()


async def insert_cancellation_request(
    conn: AsyncConnection, *, enquiry_id: int, requested_by_user_id: int, reason: str | None
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            """
            INSERT INTO enquiry_cancellation_requests (enquiry_id, requested_by_user_id, reason)
            VALUES (%s, %s, %s)
            RETURNING cancellation_request_id
            """,
            (enquiry_id, requested_by_user_id, reason),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def decide_cancellation_request(
    conn: AsyncConnection, *, cancellation_request_id: int, status: str, responded_by_user_id: int
) -> bool:
    """Record the answer only if the request is still Pending. False means someone else answered first."""
    async with conn.cursor() as cur:
        await cur.execute(
            """
            UPDATE enquiry_cancellation_requests
               SET status = %s, responded_by_user_id = %s, responded_at = now()
             WHERE cancellation_request_id = %s AND status = 'Pending'
            """,
            (status, responded_by_user_id, cancellation_request_id),
        )
        return cur.rowcount == 1
