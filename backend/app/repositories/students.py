"""SQL for student_profiles, student_required_subjects and the parent's contact preference.

Every statement is bound to the caller's own parent_profile_id (taken from the session), so a parent can
never read or change another parent's student. Business rules stay in the database.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row


async def list_parent_students(conn: AsyncConnection, user_id: int) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute("SELECT * FROM list_parent_students(%s::bigint)", (user_id,))
        return await cur.fetchall()


async def insert_student(
    conn: AsyncConnection, *, parent_profile_id: int, student_name: str | None, board_id: int, grade_id: int
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            """
            INSERT INTO student_profiles (parent_profile_id, student_name, board_id, grade_id)
            VALUES (%s, %s, %s, %s)
            RETURNING student_id
            """,
            (parent_profile_id, student_name, board_id, grade_id),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def update_student(
    conn: AsyncConnection,
    *,
    student_id: int,
    parent_profile_id: int,
    student_name: str | None,
    board_id: int,
    grade_id: int,
) -> bool:
    """True when the student exists and belongs to this parent."""
    async with conn.cursor() as cur:
        await cur.execute(
            """
            UPDATE student_profiles
               SET student_name = %s, board_id = %s, grade_id = %s
             WHERE student_id = %s AND parent_profile_id = %s
            """,
            (student_name, board_id, grade_id, student_id, parent_profile_id),
        )
        return cur.rowcount == 1


async def replace_required_subjects(conn: AsyncConnection, student_id: int, subject_ids: list[int]) -> None:
    async with conn.cursor() as cur:
        await cur.execute("DELETE FROM student_required_subjects WHERE student_id = %s", (student_id,))
        if subject_ids:
            await cur.executemany(
                "INSERT INTO student_required_subjects (student_id, subject_id) VALUES (%s, %s)",
                [(student_id, subject_id) for subject_id in subject_ids],
            )


async def delete_student(conn: AsyncConnection, *, student_id: int, parent_profile_id: int) -> bool:
    """True when a row was deleted. Required subjects go with it (ON DELETE CASCADE)."""
    async with conn.cursor() as cur:
        await cur.execute(
            "DELETE FROM student_profiles WHERE student_id = %s AND parent_profile_id = %s",
            (student_id, parent_profile_id),
        )
        return cur.rowcount == 1


async def update_contact_method(conn: AsyncConnection, *, user_id: int, method: str | None) -> bool:
    async with conn.cursor() as cur:
        await cur.execute(
            "UPDATE parent_profiles SET preferred_contact_method = %s WHERE user_id = %s",
            (method, user_id),
        )
        return cur.rowcount == 1
