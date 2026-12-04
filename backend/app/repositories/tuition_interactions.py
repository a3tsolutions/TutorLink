"""SQL for one interaction per enquiry.

Trial schedule replacement/confirmation and the two-party outcome proposal loop run through conditional writes and a
row lock. The database guard enforces the state transitions; the service enforces which signed-in participant may ask.
Ongoing tuition retains its existing status report/confirmation operations.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row


async def get_interaction(conn: AsyncConnection, interaction_id: int) -> dict[str, Any] | None:
    """The lesson with its enquiry's status, profile ids and both parties' user ids, or None when it is missing."""
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """
            SELECT ti.interaction_id, ti.enquiry_id, ti.interaction_type, ti.interaction_status,
                   ti.reported_by_user_id, ti.confirmed_by_user_id, ti.dispute_status,
                   ti.trial_scheduled_at, ti.trial_schedule_proposed_by_user_id, ti.trial_schedule_confirmed_by_user_id,
                   ti.trial_schedule_confirmed_at, ti.trial_outcome, ti.trial_outcome_proposed,
                   ti.trial_outcome_proposed_by_user_id, ti.trial_outcome_confirmer_user_id, ti.trial_outcome_confirmed_at,
                   e.status AS enquiry_status, e.parent_profile_id, e.tutor_id,
                   pp.user_id AS parent_user_id, tp.user_id AS tutor_user_id
              FROM tuition_interactions ti
              JOIN enquiries e ON e.enquiry_id = ti.enquiry_id
              JOIN parent_profiles pp ON pp.parent_profile_id = e.parent_profile_id
              JOIN tutor_profiles tp ON tp.tutor_id = e.tutor_id
             WHERE ti.interaction_id = %s
            """,
            (interaction_id,),
        )
        return await cur.fetchone()


async def insert_trial_schedule(conn: AsyncConnection, *, enquiry_id: int, scheduled_at: Any, user_id: int) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            """INSERT INTO tuition_interactions
                 (enquiry_id, interaction_type, interaction_status, reported_by_user_id,
                  trial_scheduled_at, trial_schedule_proposed_by_user_id, trial_schedule_actor_user_id)
               VALUES (%s,'TRIAL_LESSON','Scheduled',%s,%s,%s,%s) RETURNING interaction_id""",
            (enquiry_id, user_id, scheduled_at, user_id, user_id),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def replace_trial_schedule(conn: AsyncConnection, *, interaction_id: int, user_id: int, scheduled_at: Any) -> bool:
    async with conn.cursor() as cur:
        await cur.execute(
            """UPDATE tuition_interactions
                  SET trial_scheduled_at=%s, trial_schedule_proposed_by_user_id=%s, trial_schedule_actor_user_id=%s
                WHERE interaction_id=%s AND interaction_type='TRIAL_LESSON'
                  AND trial_schedule_confirmed_at IS NULL AND trial_outcome IS NULL""",
            (scheduled_at, user_id, user_id, interaction_id),
        )
        return cur.rowcount == 1


async def confirm_trial_schedule(conn: AsyncConnection, *, interaction_id: int, user_id: int) -> bool:
    async with conn.cursor() as cur:
        await cur.execute(
            """UPDATE tuition_interactions
                  SET trial_schedule_confirmed_by_user_id=%s, trial_schedule_confirmed_at=now(),
                      trial_schedule_actor_user_id=%s, confirmed_by_user_id=%s, confirmed_at=now()
                WHERE interaction_id=%s AND interaction_type='TRIAL_LESSON'
                  AND trial_schedule_confirmed_at IS NULL AND trial_schedule_proposed_by_user_id<>%s""",
            (user_id, user_id, user_id, interaction_id, user_id),
        )
        return cur.rowcount == 1


async def record_trial_outcome(conn: AsyncConnection, *, interaction_id: int, user_id: int, outcome: str) -> str | None:
    """Lock the row and progress the two-party proposal/confirmation state atomically."""
    from app.db.connection import require_transaction
    require_transaction(conn)
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT trial_outcome, trial_outcome_proposed, trial_outcome_proposed_by_user_id, trial_outcome_confirmer_user_id "
            "FROM tuition_interactions WHERE interaction_id=%s FOR UPDATE", (interaction_id,)
        )
        row = await cur.fetchone()
        if row is None:
            return None
        if row["trial_outcome"] is not None:
            return "final"
        proposed = row["trial_outcome_proposed"]
        if proposed is None:
            await cur.execute(
                "UPDATE tuition_interactions SET trial_outcome_proposed=%s, trial_outcome_proposed_by_user_id=%s, "
                "trial_outcome_confirmer_user_id=CASE WHEN %s=parent_user_id THEN tutor_user_id ELSE parent_user_id END, "
                "trial_outcome_actor_user_id=%s FROM (SELECT pp.user_id parent_user_id,tp.user_id tutor_user_id "
                "FROM tuition_interactions ti JOIN enquiries e USING(enquiry_id) JOIN parent_profiles pp USING(parent_profile_id) "
                "JOIN tutor_profiles tp USING(tutor_id) WHERE ti.interaction_id=%s) parties "
                "WHERE interaction_id=%s AND trial_schedule_confirmed_at IS NOT NULL",
                (outcome,user_id,user_id,user_id,interaction_id,interaction_id),
            )
            return "proposed"
        if user_id != row["trial_outcome_confirmer_user_id"]:
            return "forbidden"
        if outcome == proposed:
            await cur.execute(
                "UPDATE tuition_interactions SET trial_outcome=%s, trial_outcome_confirmed_at=now(), "
                "trial_outcome_actor_user_id=%s, interaction_status=%s WHERE interaction_id=%s AND trial_outcome IS NULL",
                (outcome,user_id,outcome,interaction_id),
            )
            return "confirmed"
        await cur.execute(
            "UPDATE tuition_interactions SET trial_outcome_proposed=%s, trial_outcome_confirmer_user_id=trial_outcome_proposed_by_user_id, "
            "trial_outcome_proposed_by_user_id=%s, trial_outcome_actor_user_id=%s WHERE interaction_id=%s AND trial_outcome IS NULL",
            (outcome,user_id,user_id,interaction_id),
        )
        return "countered"


async def insert_interaction(
    conn: AsyncConnection, *, enquiry_id: int, interaction_type: str, interaction_status: str, reported_by_user_id: int
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            """
            INSERT INTO tuition_interactions (enquiry_id, interaction_type, interaction_status, reported_by_user_id)
            VALUES (%s, %s, %s, %s)
            RETURNING interaction_id
            """,
            (enquiry_id, interaction_type, interaction_status, reported_by_user_id),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def update_interaction_status(
    conn: AsyncConnection, *, interaction_id: int, reported_by_user_id: int, interaction_status: str
) -> bool:
    """Change the status only while the lesson is unconfirmed. False means it was confirmed in the meantime."""
    async with conn.cursor() as cur:
        await cur.execute(
            """
            UPDATE tuition_interactions
               SET interaction_status = %s
             WHERE interaction_id = %s AND confirmed_by_user_id IS NULL
               AND reported_by_user_id = %s
            """,
            (interaction_status, interaction_id, reported_by_user_id),
        )
        return cur.rowcount == 1


async def confirm_interaction(conn: AsyncConnection, *, interaction_id: int, confirmed_by_user_id: int) -> bool:
    """Confirm only if nobody has yet. False means someone else confirmed first."""
    async with conn.cursor() as cur:
        await cur.execute(
            """
            UPDATE tuition_interactions
               SET confirmed_by_user_id = %s, confirmed_at = now()
             WHERE interaction_id = %s AND confirmed_by_user_id IS NULL
            """,
            (confirmed_by_user_id, interaction_id),
        )
        return cur.rowcount == 1
