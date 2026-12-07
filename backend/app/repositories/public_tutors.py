"""Public tutor discovery. Calls search_tutors() and get_public_tutor_profile() (both read the public_tutor_* views).

Only published tutors with an active account are ever visible; the database enforces that, not this code.
"""
from decimal import Decimal
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row

# search_tutors_by_area() (migration 012) returns every match and has no paging of its own. The ORDER BY repeats the function's own
# ordering so LIMIT/OFFSET pages are stable (no skipped or repeated rows between pages). The place is optional: a Locality,
# a Region (service area), or neither.
_SEARCH_SQL = """
SELECT *
  FROM search_tutors_by_area(
         %(mode)s::text,
         %(service_area)s::text,
         %(locality_id)s::bigint,
         %(subject_id)s::bigint,
         %(board_id)s::bigint,
         %(grade_id)s::bigint,
         %(language_id)s::bigint,
         %(max_distance_km)s::numeric)
 ORDER BY distance_km NULLS LAST, avg_rating DESC NULLS LAST, review_count DESC, tutor_id
 LIMIT %(limit)s OFFSET %(offset)s
"""


async def search_tutors(
    conn: AsyncConnection,
    *,
    mode: str,
    service_area: str | None = None,
    locality_id: int | None,
    subject_id: int | None,
    board_id: int | None,
    grade_id: int | None,
    language_id: int | None,
    max_distance_km: Decimal,
    limit: int,
    offset: int,
) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            _SEARCH_SQL,
            {
                "mode": mode,
                "service_area": service_area,
                "locality_id": locality_id,
                "subject_id": subject_id,
                "board_id": board_id,
                "grade_id": grade_id,
                "language_id": language_id,
                "max_distance_km": max_distance_km,
                "limit": limit,
                "offset": offset,
            },
        )
        return await cur.fetchall()


async def get_public_tutor_genders(conn: AsyncConnection, tutor_ids: list[int]) -> list[dict[str, Any]]:
    """Public gender of published tutors (migration 012)."""
    if not tutor_ids:
        return []
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute("SELECT tutor_id, gender FROM get_public_tutor_genders(%s::bigint[])", (tutor_ids,))
        return await cur.fetchall()


async def get_public_tutor_availability(conn: AsyncConnection, tutor_ids: list[int]) -> list[dict[str, Any]]:
    """Active weekly slots of published tutors (migration 014). Times come back as "HH:MM:SS" text."""
    if not tutor_ids:
        return []
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT tutor_id, day_of_week, start_time, end_time FROM get_public_tutor_availability(%s::bigint[])",
            (tutor_ids,),
        )
        return await cur.fetchall()


async def get_public_tutor_locations(conn: AsyncConnection, tutor_ids: list[int]) -> list[dict[str, Any]]:
    """Public location areas (Service Area, Locality, Specific Area) of published tutors, per teaching mode (migration 011)."""
    if not tutor_ids:
        return []
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT tutor_id, mode, service_area, locality_id, locality_name, specific_area FROM get_public_tutor_locations(%s::bigint[])",
            (tutor_ids,),
        )
        return await cur.fetchall()


async def get_public_tutor_profile(conn: AsyncConnection, tutor_id: int) -> dict[str, Any]:
    """Raises SQLSTATE TL404 (mapped to HTTP 404) when the tutor is unpublished, suspended or missing."""
    async with conn.cursor() as cur:
        await cur.execute("SELECT get_public_tutor_profile(%s::bigint)", (tutor_id,))
        row = await cur.fetchone()
    assert row is not None
    return row[0]
