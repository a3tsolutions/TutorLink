"""Reference data (dropdown contents). Calls get_reference_data() and list_subjects_for_level()."""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row


async def get_reference_data(conn: AsyncConnection) -> dict[str, Any]:
    """One call fills every dropdown. The function returns jsonb, which psycopg hands back as a dict."""
    async with conn.cursor() as cur:
        await cur.execute("SELECT get_reference_data()")
        row = await cur.fetchone()
    assert row is not None
    return row[0]


async def list_subjects_for_level(conn: AsyncConnection, education_level: str) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            "SELECT subject_id, subject_name FROM list_subjects_for_level(%s::text)",
            (education_level,),
        )
        return await cur.fetchall()
