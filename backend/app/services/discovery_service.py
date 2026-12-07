"""Public tutor search and profile. No sign-in is needed or checked: these routes never return 401."""
import re
from decimal import Decimal
from typing import Any

from psycopg import AsyncConnection

from app.core.errors import AppError
from app.repositories import public_tutors
from app.schemas.common import MAX_BIGINT
from app.schemas.tutors import DEFAULT_DISTANCE_KM, SearchQuery

_ID_TEXT = re.compile(r"^[0-9]{1,19}$")

# Public routes only ever return published tutors, and the database (fn_tutor_profile_guard) refuses to publish a tutor
# unless the latest identity AND qualification verification are both approved. The public database role cannot read
# verification_records, so the status is stated here instead of being looked up. Without these two fields the frontend
# showed "In progress" for every tutor.
_PUBLISHED_VERIFICATION = {"identity_status": "approved", "qualification_status": "approved"}


async def _with_gender(conn: AsyncConnection, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Adds the tutor's public gender (migration 012). Read through a function because the public role cannot read tables."""
    rows = await public_tutors.get_public_tutor_genders(conn, [int(i["tutor_id"]) for i in items])
    gender = {int(r["tutor_id"]): r["gender"] for r in rows}
    return [{**i, "gender": gender.get(int(i["tutor_id"]))} for i in items]


async def _with_locations(conn: AsyncConnection, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Adds where each tutor teaches (migration 011): `tutor_home_area` (one place or null) and `student_home_areas` (a list).

    Read through a function because the public role cannot read tables. The function already limits the rows to published
    tutors and to the modes each tutor currently offers.
    """
    rows = await public_tutors.get_public_tutor_locations(conn, [int(i["tutor_id"]) for i in items])
    tutor_home: dict[int, dict[str, Any]] = {}
    student_home: dict[int, list[dict[str, Any]]] = {}
    for r in rows:
        place = {
            "service_area": r["service_area"], "locality_id": r["locality_id"],
            "locality_name": r["locality_name"], "specific_area": r["specific_area"],
        }
        tutor_id = int(r["tutor_id"])
        if r["mode"] == "tutor_home":
            tutor_home.setdefault(tutor_id, place)  # a tutor has one place of their own
        elif r["mode"] == "home":
            student_home.setdefault(tutor_id, []).append(place)
    return [
        {**i, "tutor_home_area": tutor_home.get(int(i["tutor_id"])), "student_home_areas": student_home.get(int(i["tutor_id"]), [])}
        for i in items
    ]


async def _with_availability(conn: AsyncConnection, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Adds each tutor's active weekly slots (migration 014) so the time-of-day and weekday filters work without one profile request per tutor."""
    rows = await public_tutors.get_public_tutor_availability(conn, [int(i["tutor_id"]) for i in items])
    slots: dict[int, list[dict[str, Any]]] = {}
    for r in rows:
        slots.setdefault(int(r["tutor_id"]), []).append(
            {"day_of_week": r["day_of_week"], "start_time": r["start_time"], "end_time": r["end_time"]}
        )
    return [{**i, "availability": slots.get(int(i["tutor_id"]), [])} for i in items]


async def search(conn: AsyncConnection, query: SearchQuery) -> list[dict[str, Any]]:
    distance = query.max_distance_km if query.max_distance_km is not None else DEFAULT_DISTANCE_KM
    rows = await public_tutors.search_tutors(
        conn,
        mode=query.mode,
        service_area=query.service_area,
        locality_id=query.locality_id,
        subject_id=query.subject_id,
        board_id=query.board_id,
        grade_id=query.grade_id,
        language_id=query.language_id,
        max_distance_km=Decimal(str(distance)),
        limit=query.limit,
        offset=query.offset,
    )
    rows_with_gender = await _with_gender(conn, [{**row, **_PUBLISHED_VERIFICATION} for row in rows])
    rows_with_locations = await _with_locations(conn, rows_with_gender)
    return await _with_availability(conn, rows_with_locations)


def _parse_tutor_id(raw: str) -> int:
    """A tutor id that cannot exist (not a number, zero, too large) is simply 'not found', never a validation error.

    The frontend treats 404 as "this tutor is not public" and quietly skips that tutor.
    """
    if _ID_TEXT.match(raw):
        value = int(raw)
        if 1 <= value <= MAX_BIGINT:
            return value
    raise AppError(404, "not_found", "That tutor was not found.")


async def get_public_profile(conn: AsyncConnection, raw_tutor_id: str) -> dict[str, Any]:
    profile = await public_tutors.get_public_tutor_profile(conn, _parse_tutor_id(raw_tutor_id))
    with_gender = await _with_gender(conn, [{**profile, **_PUBLISHED_VERIFICATION}])
    return (await _with_locations(conn, with_gender))[0]
