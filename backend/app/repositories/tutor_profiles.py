"""SQL for the signed-in tutor's own data: tutor_profiles, tutor_teaching_languages, tutor_service_areas, and the
functions get_tutor_dashboard, get_tutor_profile_for_edit, get_tutor_offering_rows, add_tutor_offerings and
remove_tutor_offerings.

The offering functions are SECURITY DEFINER and do not check who calls them, so tutor_id must always come from
the session (see services/tutor_service.py), never from a request.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row

# The only columns a tutor may write directly. profile_status and submitted_for_review_at are deliberately absent.
EDITABLE_COLUMNS = (
    "bio",
    "qualifications_summary",
    "experience_years",
    "offers_home_tuition",
    "offers_online_tuition",
    "offers_tutor_home_tuition",
    "home_locality_id",
)


async def lock_profile_photo_url(conn: AsyncConnection, tutor_id: int) -> str | None:
    async with conn.cursor() as cur:
        await cur.execute("SELECT photo_url FROM tutor_profiles WHERE tutor_id = %s FOR UPDATE", (tutor_id,))
        row = await cur.fetchone()
    if row is None:
        raise LookupError("Tutor profile does not exist")
    return row[0]


async def set_profile_photo_url(conn: AsyncConnection, tutor_id: int, photo_url: str | None) -> bool:
    async with conn.cursor() as cur:
        await cur.execute("UPDATE tutor_profiles SET photo_url = %s WHERE tutor_id = %s", (photo_url, tutor_id))
        return cur.rowcount == 1


async def get_tutor_dashboard(conn: AsyncConnection, user_id: int) -> dict[str, Any]:
    async with conn.cursor() as cur:
        await cur.execute("SELECT get_tutor_dashboard(%s)", (user_id,))
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def get_tutor_profile_for_edit(conn: AsyncConnection, user_id: int) -> dict[str, Any]:
    async with conn.cursor() as cur:
        await cur.execute("SELECT get_tutor_profile_for_edit(%s)", (user_id,))
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def get_tutor_offering_rows(conn: AsyncConnection, tutor_id: int) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT board_id, board_name, from_class, to_class, subjects FROM get_tutor_offering_rows(%s)",
            (tutor_id,),
        )
        return await cur.fetchall()


async def insert_tutor_profile(conn: AsyncConnection, user_id: int, values: dict[str, Any]) -> tuple[int, str]:
    """Creates the row on the first save. `values` holds only keys from EDITABLE_COLUMNS (already completed
    with defaults by the service). Returns (tutor_id, profile_status)."""
    columns = ["user_id", *values]
    placeholders = ", ".join(["%s"] * len(columns))
    async with conn.cursor() as cur:
        await cur.execute(
            f"INSERT INTO tutor_profiles ({', '.join(columns)}) VALUES ({placeholders}) RETURNING tutor_id, profile_status",
            (user_id, *values.values()),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0], row[1]


async def update_tutor_profile(conn: AsyncConnection, tutor_id: int, values: dict[str, Any]) -> str:
    """Updates only the given columns (names come from EDITABLE_COLUMNS, never from the request) and returns the
    resulting profile_status, which the database may have moved from published to pending_review."""
    unknown = set(values) - set(EDITABLE_COLUMNS)
    if unknown:
        raise ValueError(f"Not an editable column: {sorted(unknown)}")
    if not values:
        async with conn.cursor() as cur:
            await cur.execute("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor_id,))
            row = await cur.fetchone()
        assert row is not None
        return row[0]
    assignments = ", ".join(f"{name} = %s" for name in values)
    async with conn.cursor() as cur:
        await cur.execute(
            f"UPDATE tutor_profiles SET {assignments} WHERE tutor_id = %s RETURNING profile_status",
            (*values.values(), tutor_id),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def submit_for_review(conn: AsyncConnection, tutor_id: int) -> str | None:
    """Moves draft / changes_requested / rejected to pending_review. Returns the new status, or None when the
    profile was not in one of those states (someone else got there first, or it is already submitted/published)."""
    async with conn.cursor() as cur:
        await cur.execute(
            """
            UPDATE tutor_profiles SET profile_status = 'pending_review'
             WHERE tutor_id = %s AND profile_status IN ('draft', 'changes_requested', 'rejected')
            RETURNING profile_status
            """,
            (tutor_id,),
        )
        row = await cur.fetchone()
    return row[0] if row else None


async def get_profile_status(conn: AsyncConnection, tutor_id: int) -> str | None:
    async with conn.cursor() as cur:
        await cur.execute("SELECT profile_status FROM tutor_profiles WHERE tutor_id = %s", (tutor_id,))
        row = await cur.fetchone()
    return row[0] if row else None


async def add_tutor_offerings(
    conn: AsyncConnection, *, tutor_id: int, board_id: int, from_grade_id: int, to_grade_id: int, subject_ids: list[int]
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            "SELECT add_tutor_offerings(%s, %s, %s, %s, %s::bigint[])",
            (tutor_id, board_id, from_grade_id, to_grade_id, subject_ids),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def remove_tutor_offerings(
    conn: AsyncConnection, *, tutor_id: int, board_id: int, from_grade_id: int, to_grade_id: int, subject_ids: list[int]
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            "SELECT remove_tutor_offerings(%s, %s, %s, %s, %s::bigint[])",
            (tutor_id, board_id, from_grade_id, to_grade_id, subject_ids),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def list_language_ids(conn: AsyncConnection, tutor_id: int) -> list[int]:
    async with conn.cursor() as cur:
        await cur.execute("SELECT language_id FROM tutor_teaching_languages WHERE tutor_id = %s", (tutor_id,))
        return [r[0] for r in await cur.fetchall()]


async def insert_languages(conn: AsyncConnection, tutor_id: int, language_ids: list[int]) -> None:
    if not language_ids:
        return
    async with conn.cursor() as cur:
        await cur.execute(
            "INSERT INTO tutor_teaching_languages (tutor_id, language_id) "
            "SELECT %s, unnest(%s::bigint[]) ON CONFLICT DO NOTHING",
            (tutor_id, language_ids),
        )


async def delete_languages_not_in(conn: AsyncConnection, tutor_id: int, keep_ids: list[int]) -> None:
    async with conn.cursor() as cur:
        await cur.execute(
            "DELETE FROM tutor_teaching_languages WHERE tutor_id = %s AND NOT (language_id = ANY(%s::bigint[]))",
            (tutor_id, keep_ids),
        )


async def insert_service_areas(conn: AsyncConnection, tutor_id: int, locality_ids: list[int]) -> None:
    if not locality_ids:
        return
    async with conn.cursor() as cur:
        await cur.execute(
            "INSERT INTO tutor_service_areas (tutor_id, locality_id) "
            "SELECT %s, unnest(%s::bigint[]) ON CONFLICT DO NOTHING",
            (tutor_id, locality_ids),
        )


async def delete_service_areas_not_in(conn: AsyncConnection, tutor_id: int, keep_ids: list[int]) -> None:
    async with conn.cursor() as cur:
        await cur.execute(
            "DELETE FROM tutor_service_areas WHERE tutor_id = %s AND NOT (locality_id = ANY(%s::bigint[]))",
            (tutor_id, keep_ids),
        )
