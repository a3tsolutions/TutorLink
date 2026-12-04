"""SQL for the users, parent_profiles and tutor_profiles tables (sign-up and session lookups only).

Plain parameterized SQL, nothing built from strings. Business rules (for example "a user's role must
match the profile table") stay in the database triggers.
"""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row

_USER_COLUMNS = "user_id, full_name, email, phone, password_hash, role, account_status, email_verified_at"


async def get_user_by_email(conn: AsyncConnection, email: str) -> dict[str, Any] | None:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(f"SELECT {_USER_COLUMNS} FROM users WHERE email = %s", (email,))
        return await cur.fetchone()


async def get_user_by_id(conn: AsyncConnection, user_id: int) -> dict[str, Any] | None:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(f"SELECT {_USER_COLUMNS} FROM users WHERE user_id = %s", (user_id,))
        return await cur.fetchone()


async def insert_user(
    conn: AsyncConnection, *, full_name: str, email: str, phone: str | None, password_hash: str, role: str
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            "INSERT INTO users (full_name, email, phone, password_hash, role) VALUES (%s, %s, %s, %s, %s) RETURNING user_id",
            (full_name, email, phone, password_hash, role),
        )
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def insert_parent_profile(conn: AsyncConnection, user_id: int) -> int:
    async with conn.cursor() as cur:
        await cur.execute("INSERT INTO parent_profiles (user_id) VALUES (%s) RETURNING parent_profile_id", (user_id,))
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def update_password_hash(conn: AsyncConnection, user_id: int, password_hash: str) -> None:
    async with conn.cursor() as cur:
        await cur.execute("UPDATE users SET password_hash = %s WHERE user_id = %s", (password_hash, user_id))


async def get_profile_ids(conn: AsyncConnection, user_id: int) -> dict[str, Any]:
    """The caller's own profile ids (None when the profile does not exist yet) and contact preference."""
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """
            SELECT pp.parent_profile_id, pp.preferred_contact_method, tp.tutor_id
              FROM users u
              LEFT JOIN parent_profiles pp ON pp.user_id = u.user_id
              LEFT JOIN tutor_profiles tp ON tp.user_id = u.user_id
             WHERE u.user_id = %s
            """,
            (user_id,),
        )
        row = await cur.fetchone()
    return row or {"parent_profile_id": None, "preferred_contact_method": None, "tutor_id": None}
