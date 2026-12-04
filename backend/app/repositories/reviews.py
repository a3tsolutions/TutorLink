"""SQL for reviews: writing one, and listing a parent's own.

The database decides whether a lesson can be reviewed (confirmed, not disputed, a status that qualifies, parent and
tutor match the enquiry, one review per lesson, rating 1 to 5, text up to 500 characters). Hiding or restoring a
review is an admin action through review_moderation_records and is never done here.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row


async def list_reviews_by_parent(
    conn: AsyncConnection, *, parent_profile_id: int, limit: int, offset: int
) -> list[dict[str, Any]]:
    """The reviews WRITTEN BY this parent profile, newest first, hidden ones included. The parent profile id is the only
    filter and always comes from the session, never from the request."""
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT r.review_id, r.tutor_id, u.full_name AS tutor_name, r.rating, r.review_text,
                      r.moderation_status, r.created_at
                 FROM reviews r
                 JOIN tutor_profiles tp ON tp.tutor_id = r.tutor_id
                 JOIN users u ON u.user_id = tp.user_id
                WHERE r.parent_profile_id = %s
                ORDER BY r.created_at DESC, r.review_id DESC
                LIMIT %s OFFSET %s""",
            (parent_profile_id, limit, offset),
        )
        return await cur.fetchall()


async def insert_review(
    conn: AsyncConnection,
    *,
    interaction_id: int,
    parent_profile_id: int,
    tutor_id: int,
    rating: int,
    review_text: str | None,
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            """
            INSERT INTO reviews (interaction_id, parent_profile_id, tutor_id, rating, review_text)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING review_id
            """,
            (interaction_id, parent_profile_id, tutor_id, rating, review_text),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]
