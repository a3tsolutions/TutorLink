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
    TutorProfilePatch,
)
from app.services.auth_service import AuthenticatedUser

_NO_PROFILE = "Save your tutor profile first."

# The first save creates the row, which needs these NOT NULL columns.
_NEW_PROFILE_DEFAULTS: dict[str, Any] = {"qualifications_summary": "", "experience_years": 0}

_FK_FIELDS = {
    "tutor_teaching_languages_language_id_fkey": ("language_ids", "One of the languages is not valid."),
    "tutor_offerings_board_id_fkey": ("board_id", "Choose a valid board."),
    "tutor_offerings_grade_id_fkey": ("from_grade_id", "Choose a valid class."),
    "tutor_offerings_subject_id_fkey": ("subject_ids", "One of the subjects is not valid."),
}

_CHECK_FIELDS = {
    "chk_tutor_has_teaching_mode": ("offers_online_tuition", "Choose at least one way of teaching."),
    "chk_tutor_gender_required": ("gender", "Choose your gender before submitting your profile."),
}
_AREA_FIELDS = ("tutor_home_area", "student_home_areas")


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
    tutor_id = tutor_id_of(user)
    result = await tutor_profiles.get_tutor_dashboard(conn, user.user_id)
    # Gender is checked by the database at submission; the list shown to the tutor must say so too.
    if await tutor_profiles.get_gender(conn, tutor_id) is None:
        result = {**result, "missing_for_publication": [*result.get("missing_for_publication", []), "gender"]}
    return result


async def profile_for_edit(conn: AsyncConnection, user: AuthenticatedUser) -> dict[str, Any]:
    tutor_id = tutor_id_of(user)
    result = await tutor_profiles.get_tutor_profile_for_edit(conn, user.user_id)
    return {**result, "gender": await tutor_profiles.get_gender(conn, tutor_id)}


async def update_profile(conn: AsyncConnection, user: AuthenticatedUser, payload: TutorProfilePatch) -> str:
    """Saves the fields that were sent. The first save creates the profile row. Returns the resulting profile_status:
    editing a published profile's visible fields sends it back to pending_review (the database does that)."""
    values = {name: getattr(payload, name) for name in payload.model_fields_set if name not in _AREA_FIELDS}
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
                tutor_id, status = await tutor_profiles.insert_tutor_profile(conn, user.user_id, merged)
            else:
                tutor_id = user.tutor_id
                status = await tutor_profiles.update_tutor_profile(conn, tutor_id, values)
            if payload.model_fields_set & {*_AREA_FIELDS, "offers_tutor_home_tuition"}:
                await _save_areas(conn, tutor_id, payload)
                # Changing the tutor-home area can send a published profile back to review.
                status = await tutor_profiles.get_profile_status(conn, tutor_id) or status
            return status
    except ForeignKeyViolation as exc:
        raise _reference_error(exc) from exc
    except CheckViolation as exc:  # a CHECK constraint on tutor_profiles
        constraint = getattr(getattr(exc, "diag", None), "constraint_name", None)
        if constraint in _CHECK_FIELDS:
            raise _validation(*_CHECK_FIELDS[constraint]) from exc
        raise


async def _save_areas(conn: AsyncConnection, tutor_id: int, payload: TutorProfilePatch) -> None:
    """Runs inside the profile transaction, after the mode flags are saved, so any error rolls everything back."""
    sent = payload.model_fields_set
    changes = []
    if "tutor_home_area" in sent:
        changes.append(("tutor_home", "tutor_home_area", [payload.tutor_home_area] if payload.tutor_home_area else []))
    if "student_home_areas" in sent:
        changes.append(("home", "student_home_areas", payload.student_home_areas or []))

    offers_home, offers_tutor_home, has_tutor_home = await tutor_profiles.get_mode_area_state(conn, tutor_id)
    for mode, field, areas in changes:
        if not areas:
            continue
        if not (offers_home if mode == "home" else offers_tutor_home):
            raise _validation(field, "Turn on this way of teaching before adding its area.")
        known = await tutor_profiles.list_service_areas(conn)
        ids = [a.locality_id for a in areas if a.locality_id is not None]
        localities = await tutor_profiles.listed_localities(conn, ids) if ids else {}
        for a in areas:
            if a.service_area not in known:
                raise _validation(field, "Choose a valid Region.")
            if a.locality_id is not None and localities.get(a.locality_id) != a.service_area:
                raise _validation(field, "Choose a Locality within its Region.")

    will_have_tutor_home = bool(payload.tutor_home_area) if "tutor_home_area" in sent else has_tutor_home
    if offers_tutor_home and not will_have_tutor_home:
        raise _validation("tutor_home_area", "Choose the Region where you teach at your home.")

    for mode, _, areas in changes:
        await tutor_profiles.replace_location_areas(
            conn, tutor_id, mode, [(a.service_area, a.locality_id, a.specific_area) for a in areas]
        )


async def submit_for_review(conn: AsyncConnection, user: AuthenticatedUser) -> str:
    tutor_id = tutor_id_of(user)
    try:
        async with conn.transaction():
            status = await tutor_profiles.submit_for_review(conn, tutor_id)
            if status is not None:
                return status
            current = await tutor_profiles.get_profile_status(conn, tutor_id)
    except CheckViolation as exc:  # the database refuses a submission without a gender
        constraint = getattr(getattr(exc, "diag", None), "constraint_name", None)
        if constraint in _CHECK_FIELDS:
            raise _validation(*_CHECK_FIELDS[constraint]) from exc
        raise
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

