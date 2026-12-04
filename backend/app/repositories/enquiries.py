"""SQL for enquiries, enquiry_subjects and enquiry_responses, plus the inbox and thread functions.

The database triggers decide whether a change is allowed (status transitions, who may accept, subjects the
tutor teaches, published tutors only). This module only runs the statements; the service decides who may ask.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row


async def list_my_enquiries(
    conn: AsyncConnection, *, user_id: int, status: str | None, limit: int, offset: int
) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT * FROM list_my_enquiries(%s::bigint, %s::text, %s::integer, %s::integer)",
            (user_id, status, limit, offset),
        )
        return await cur.fetchall()


async def get_enquiry_thread(conn: AsyncConnection, *, user_id: int, enquiry_id: int) -> dict[str, Any]:
    """jsonb from the database; raises TL404 (mapped to 404) unless the user is the parent or tutor."""
    async with conn.cursor() as cur:
        await cur.execute("SELECT get_enquiry_thread(%s::bigint, %s::bigint)", (user_id, enquiry_id))
        row = await cur.fetchone()
    assert row is not None
    thread = row[0]
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT interaction_id, trial_scheduled_at, trial_schedule_proposed_by_user_id,
                      trial_schedule_confirmed_by_user_id, trial_schedule_confirmed_at,
                      trial_outcome, trial_outcome_proposed, trial_outcome_proposed_by_user_id,
                      trial_outcome_confirmer_user_id, trial_outcome_confirmed_at
                 FROM tuition_interactions WHERE enquiry_id=%s""", (enquiry_id,)
        )
        states = await cur.fetchall()
    by_id = {str(x["interaction_id"]): x for x in states}
    for interaction in thread.get("interactions", []):
        state = by_id.get(str(interaction["interaction_id"]))
        if state:
            interaction.update(state)
    return thread


async def get_enquiry_parties(conn: AsyncConnection, enquiry_id: int) -> dict[str, Any] | None:
    """Status plus the parent's and tutor's user ids, or None when the enquiry does not exist."""
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """
            SELECT o_status AS status, o_parent_user AS parent_user_id, o_tutor_user AS tutor_user_id
              FROM fn_enquiry_parties(%s::bigint)
            """,
            (enquiry_id,),
        )
        row = await cur.fetchone()
    if row is None or row["status"] is None:
        return None
    return row


async def insert_enquiry(
    conn: AsyncConnection, *, parent_profile_id: int, student_id: int, tutor_id: int, message: str
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            """
            INSERT INTO enquiries (parent_profile_id, student_id, tutor_id, message)
            VALUES (%s, %s, %s, %s)
            RETURNING enquiry_id
            """,
            (parent_profile_id, student_id, tutor_id, message),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def insert_enquiry_subjects(conn: AsyncConnection, enquiry_id: int, subject_ids: list[int]) -> None:
    async with conn.cursor() as cur:
        await cur.executemany(
            "INSERT INTO enquiry_subjects (enquiry_id, subject_id) VALUES (%s, %s)",
            [(enquiry_id, subject_id) for subject_id in subject_ids],
        )


async def insert_enquiry_response(
    conn: AsyncConnection, *, enquiry_id: int, responder_user_id: int, response_type: str, response_text: str | None
) -> None:
    async with conn.cursor() as cur:
        await cur.execute(
            """
            INSERT INTO enquiry_responses (enquiry_id, responder_user_id, response_type, response_text)
            VALUES (%s, %s, %s, %s)
            """,
            (enquiry_id, responder_user_id, response_type, response_text),
        )


async def set_status_if(conn: AsyncConnection, *, enquiry_id: int, from_status: str, to_status: str) -> bool:
    """Change the status only if it is still `from_status`. False means someone else changed it first."""
    async with conn.cursor() as cur:
        await cur.execute(
            "UPDATE enquiries SET status = %s WHERE enquiry_id = %s AND status = %s",
            (to_status, enquiry_id, from_status),
        )
        return cur.rowcount == 1
