"""A parent's students and contact preference. Every call is bound to the parent profile of the signed-in user."""
from typing import Any

from psycopg import AsyncConnection
from psycopg.errors import ForeignKeyViolation, RestrictViolation

from app.core.errors import AppError
from app.repositories import reviews, students
from app.schemas.common import parse_id_or_404
from app.schemas.reviews import MyReviewsQuery
from app.schemas.students import ContactMethodInput, StudentInput
from app.services.auth_service import AuthenticatedUser

_STUDENT_NOT_FOUND = "That student was not found."

# Which request field a foreign key on these tables belongs to.
_FK_FIELDS = {
    "student_profiles_board_id_fkey": ("board_id", "Choose a valid board."),
    "student_profiles_grade_id_fkey": ("grade_id", "Choose a valid class."),
    "student_required_subjects_subject_id_fkey": ("required_subject_ids", "One of the subjects is not valid."),
}


def parent_profile_id_of(user: AuthenticatedUser) -> int:
    if user.parent_profile_id is None:
        raise AppError(404, "not_found", "Your parent profile was not found.")
    return user.parent_profile_id


def _reference_error(exc: ForeignKeyViolation) -> AppError:
    field = _FK_FIELDS.get(getattr(exc.diag, "constraint_name", None) or "")
    if field is None:
        return AppError(400, "invalid_reference", "A referenced record is invalid.")
    return AppError(422, "validation", "Request validation failed.", {field[0]: field[1]})


async def list_students(conn: AsyncConnection, user: AuthenticatedUser) -> list[dict[str, Any]]:
    parent_profile_id_of(user)
    return await students.list_parent_students(conn, user.user_id)


async def create_student(conn: AsyncConnection, user: AuthenticatedUser, payload: StudentInput) -> int:
    parent_id = parent_profile_id_of(user)
    try:
        async with conn.transaction():
            student_id = await students.insert_student(
                conn,
                parent_profile_id=parent_id,
                student_name=payload.student_name,
                board_id=payload.board_id,
                grade_id=payload.grade_id,
            )
            await students.replace_required_subjects(conn, student_id, payload.required_subject_ids)
    except ForeignKeyViolation as exc:
        raise _reference_error(exc) from exc
    return student_id


async def update_student(conn: AsyncConnection, user: AuthenticatedUser, raw_student_id: str, payload: StudentInput) -> None:
    parent_id = parent_profile_id_of(user)
    student_id = parse_id_or_404(raw_student_id, _STUDENT_NOT_FOUND)
    try:
        async with conn.transaction():
            found = await students.update_student(
                conn,
                student_id=student_id,
                parent_profile_id=parent_id,
                student_name=payload.student_name,
                board_id=payload.board_id,
                grade_id=payload.grade_id,
            )
            if not found:
                raise AppError(404, "not_found", _STUDENT_NOT_FOUND)
            await students.replace_required_subjects(conn, student_id, payload.required_subject_ids)
    except ForeignKeyViolation as exc:
        raise _reference_error(exc) from exc


async def delete_student(conn: AsyncConnection, user: AuthenticatedUser, raw_student_id: str) -> None:
    parent_id = parent_profile_id_of(user)
    student_id = parse_id_or_404(raw_student_id, _STUDENT_NOT_FOUND)
    try:
        deleted = await students.delete_student(conn, student_id=student_id, parent_profile_id=parent_id)
    except (RestrictViolation, ForeignKeyViolation) as exc:
        raise AppError(
            409, "dependency", "This student has enquiries, so the profile cannot be deleted."
        ) from exc
    if not deleted:
        raise AppError(404, "not_found", _STUDENT_NOT_FOUND)


async def set_contact_method(conn: AsyncConnection, user: AuthenticatedUser, payload: ContactMethodInput) -> None:
    parent_profile_id_of(user)
    if not await students.update_contact_method(conn, user_id=user.user_id, method=payload.preferred_contact_method):
        raise AppError(404, "not_found", "Your parent profile was not found.")


async def list_my_reviews(conn: AsyncConnection, user: AuthenticatedUser, query: MyReviewsQuery) -> list[dict[str, Any]]:
    """The reviews this parent wrote. The parent profile comes from the session, so no other parent's review is reachable.
    Writing and hiding reviews are unchanged: the database still decides who may review which lesson."""
    return await reviews.list_reviews_by_parent(
        conn, parent_profile_id=parent_profile_id_of(user), limit=query.limit, offset=query.offset
    )
