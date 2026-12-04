"""The signed-in tutor's profile, offerings, languages and service areas.

The database enforces the rules (for example a published profile goes back to pending_review when a visible field
changes, a published tutor keeps one language, offerings must match the class's education level). This module adds
what the database cannot know: WHICH tutor is asking. tutor_id always comes from the session. profile_status never
comes from the request: it changes only through submit_for_review (and the admin routes later).
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.errors import CheckViolation, ForeignKeyViolation, RestrictViolation

from app.core.errors import AppError
from app.repositories import tutor_profiles
from app.schemas.tutor import (
    LanguagesInput,
    OfferingChangeInput,
    ServiceAreasInput,
    TutorProfilePatch,
)
from app.services.auth_service import AuthenticatedUser

_NO_PROFILE = "Save your tutor profile first."

# The first save creates the row, which needs these NOT NULL columns.
_NEW_PROFILE_DEFAULTS: dict[str, Any] = {"qualifications_summary": "", "experience_years": 0}

_FK_FIELDS = {
    "tutor_profiles_home_locality_id_fkey": ("home_locality_id", "Choose a valid locality."),
    "tutor_teaching_languages_language_id_fkey": ("language_ids", "One of the languages is not valid."),
    "tutor_service_areas_locality_id_fkey": ("locality_ids", "One of the localities is not valid."),
    "tutor_offerings_board_id_fkey": ("board_id", "Choose a valid board."),
    "tutor_offerings_grade_id_fkey": ("from_grade_id", "Choose a valid class."),
    "tutor_offerings_subject_id_fkey": ("subject_ids", "One of the subjects is not valid."),
}

_CHECK_FIELDS = {
    "chk_tutor_has_teaching_mode": ("offers_online_tuition", "Choose at least one way of teaching."),
    "chk_tutor_home_locality_required": ("home_locality_id", "Choose the locality where you teach at your home."),
}


def tutor_id_of(user: AuthenticatedUser) -> int:
    if user.tutor_id is None:
        raise AppError(404, "not_found", _NO_PROFILE)
    return user.tutor_id


def _validation(field: str, message: str) -> AppError:
    return AppError(422, "validation", "Request validation failed.", {field: message})


def _reference_error(exc: ForeignKeyViolation) -> AppError:
    entry = _FK_FIELDS.get(getattr(exc.diag, "constraint_name", None) or "")
    if entry is None:
        return AppError(400, "invalid_reference", "A referenced record is invalid.")
    return _validation(*entry)


async def dashboard(conn: AsyncConnection, user: AuthenticatedUser) -> dict[str, Any]:
    tutor_id_of(user)
    return await tutor_profiles.get_tutor_dashboard(conn, user.user_id)


async def profile_for_edit(conn: AsyncConnection, user: AuthenticatedUser) -> dict[str, Any]:
    tutor_id_of(user)
    return await tutor_profiles.get_tutor_profile_for_edit(conn, user.user_id)


async def update_profile(conn: AsyncConnection, user: AuthenticatedUser, payload: TutorProfilePatch) -> str:
    """Saves the fields that were sent. The first save creates the profile row. Returns the resulting profile_status:
    editing a published profile's visible fields sends it back to pending_review (the database does that)."""
    values = {name: getattr(payload, name) for name in payload.model_fields_set}
    try:
        async with conn.transaction():
            if user.tutor_id is None:
                merged = {**_NEW_PROFILE_DEFAULTS, **values}
                if not (
                    merged.get("offers_home_tuition")
                    or merged.get("offers_online_tuition")
                    or merged.get("offers_tutor_home_tuition")
                ):
                    raise _validation("offers_online_tuition", _CHECK_FIELDS["chk_tutor_has_teaching_mode"][1])
                _, status = await tutor_profiles.insert_tutor_profile(conn, user.user_id, merged)
                return status
            return await tutor_profiles.update_tutor_profile(conn, user.tutor_id, values)
    except ForeignKeyViolation as exc:
        raise _reference_error(exc) from exc
    except CheckViolation as exc:  # a CHECK constraint on tutor_profiles
        constraint = getattr(getattr(exc, "diag", None), "constraint_name", None)
        if constraint in _CHECK_FIELDS:
            raise _validation(*_CHECK_FIELDS[constraint]) from exc
        raise


async def submit_for_review(conn: AsyncConnection, user: AuthenticatedUser) -> str:
    tutor_id = tutor_id_of(user)
    async with conn.transaction():
        status = await tutor_profiles.submit_for_review(conn, tutor_id)
        if status is not None:
            return status
        current = await tutor_profiles.get_profile_status(conn, tutor_id)
    if current == "pending_review":
        raise AppError(409, "conflict", "Your profile is already waiting for review.")
    if current == "published":
        raise AppError(409, "conflict", "Your profile is already published.")
    raise AppError(404, "not_found", _NO_PROFILE)


async def offering_rows(conn: AsyncConnection, user: AuthenticatedUser) -> list[dict[str, Any]]:
    return await tutor_profiles.get_tutor_offering_rows(conn, tutor_id_of(user))


async def add_offerings(conn: AsyncConnection, user: AuthenticatedUser, payload: OfferingChangeInput) -> int:
    tutor_id = tutor_id_of(user)
    try:
        async with conn.transaction():
            return await tutor_profiles.add_tutor_offerings(
                conn,
                tutor_id=tutor_id,
                board_id=payload.board_id,
                from_grade_id=payload.from_grade_id,
                to_grade_id=payload.to_grade_id,
                subject_ids=payload.subject_ids,
            )
    except ForeignKeyViolation as exc:
        raise _reference_error(exc) from exc


async def remove_offerings(conn: AsyncConnection, user: AuthenticatedUser, payload: OfferingChangeInput) -> int:
    tutor_id = tutor_id_of(user)
    try:
        async with conn.transaction():
            return await tutor_profiles.remove_tutor_offerings(
                conn,
                tutor_id=tutor_id,
                board_id=payload.board_id,
                from_grade_id=payload.from_grade_id,
                to_grade_id=payload.to_grade_id,
                subject_ids=payload.subject_ids,
            )
    except RestrictViolation as exc:
        # "The last offering of a subject cannot be removed while an active fee uses that subject."
        raise AppError(409, "dependency", _readable(exc, "An active fee still uses one of these subjects.")) from exc


def _readable(exc: Exception, fallback: str) -> str:
    text = getattr(getattr(exc, "diag", None), "message_primary", None)
    return text.strip() if isinstance(text, str) and text.strip() and len(text) <= 300 else fallback


async def set_languages(conn: AsyncConnection, user: AuthenticatedUser, payload: LanguagesInput) -> None:
    """Makes the tutor's teaching languages exactly the given list. New ones are added BEFORE the others are removed,
    so a published tutor never passes through zero languages (the database forbids that)."""
    tutor_id = tutor_id_of(user)
    try:
        async with conn.transaction():
            await tutor_profiles.insert_languages(conn, tutor_id, payload.language_ids)
            await tutor_profiles.delete_languages_not_in(conn, tutor_id, payload.language_ids)
    except ForeignKeyViolation as exc:
        raise _reference_error(exc) from exc


async def set_service_areas(conn: AsyncConnection, user: AuthenticatedUser, payload: ServiceAreasInput) -> None:
    tutor_id = tutor_id_of(user)
    try:
        async with conn.transaction():
            await tutor_profiles.insert_service_areas(conn, tutor_id, payload.locality_ids)
            await tutor_profiles.delete_service_areas_not_in(conn, tutor_id, payload.locality_ids)
    except ForeignKeyViolation as exc:
        raise _reference_error(exc) from exc
