"""SQL access for dispute cases. Callers own authorization and transaction boundaries."""
from typing import Any

from psycopg import AsyncConnection
from psycopg.rows import dict_row

from app.db.connection import require_transaction


async def lock_case(conn: AsyncConnection, dispute_id: int) -> dict[str, Any] | None:
    require_transaction(conn)
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT d.*, e.status AS enquiry_status,
                      pp.user_id AS parent_user_id, pu.full_name AS parent_name, pu.email AS parent_email,
                      tp.user_id AS tutor_user_id, tu.full_name AS tutor_name, tu.email AS tutor_email,
                      ru.full_name AS reporter_name
                 FROM disputes d JOIN enquiries e USING(enquiry_id)
                 JOIN parent_profiles pp USING(parent_profile_id) JOIN users pu ON pu.user_id=pp.user_id
                 JOIN tutor_profiles tp USING(tutor_id) JOIN users tu ON tu.user_id=tp.user_id
                 JOIN users ru ON ru.user_id=d.reporter_user_id
                WHERE d.dispute_id=%s FOR UPDATE OF d""", (dispute_id,)
        )
        return await cur.fetchone()


async def get_case(conn: AsyncConnection, dispute_id: int, *, party_user_id: int | None = None) -> dict[str, Any] | None:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT d.*, pp.user_id AS parent_user_id, pu.full_name AS parent_name,
                      tp.user_id AS tutor_user_id, tu.full_name AS tutor_name,
                      ru.full_name AS reporter_name
                 FROM disputes d JOIN enquiries e USING(enquiry_id)
                 JOIN parent_profiles pp USING(parent_profile_id) JOIN users pu ON pu.user_id=pp.user_id
                 JOIN tutor_profiles tp USING(tutor_id) JOIN users tu ON tu.user_id=tp.user_id
                 JOIN users ru ON ru.user_id=d.reporter_user_id
                WHERE d.dispute_id=%s AND (%s::bigint IS NULL OR %s IN (pp.user_id,tp.user_id))""",
            (dispute_id, party_user_id, party_user_id),
        )
        return await cur.fetchone()


async def list_party_cases(conn: AsyncConnection, enquiry_id: int, user_id: int) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute("""SELECT dispute_id FROM disputes WHERE enquiry_id=%s ORDER BY created_at DESC,dispute_id DESC""", (enquiry_id,))
        ids = [r["dispute_id"] for r in await cur.fetchall()]
    rows = []
    for dispute_id in ids:
        row = await get_case(conn, dispute_id, party_user_id=user_id)
        if row:
            rows.append(row)
    return rows


async def list_admin(conn: AsyncConnection, status: str | None, limit: int, offset: int) -> list[dict[str, Any]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute(
            """SELECT d.dispute_id FROM disputes d WHERE (%s::text IS NULL OR d.status=%s::text)
                ORDER BY d.updated_at DESC,d.dispute_id DESC LIMIT %s OFFSET %s""",(status,status,limit,offset))
        ids=[r["dispute_id"] for r in await cur.fetchall()]
    rows=[]
    for dispute_id in ids:
        row=await get_case(conn,dispute_id)
        if row: rows.append(row)
    return rows


async def children(conn: AsyncConnection, dispute_id: int) -> dict[str, list[dict[str, Any]]]:
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute("""SELECT r.responder_user_id,u.full_name responder_name,r.response_text,r.created_at
             FROM dispute_responses r JOIN users u ON u.user_id=r.responder_user_id WHERE r.dispute_id=%s ORDER BY r.created_at""",(dispute_id,))
        responses=await cur.fetchall()
        await cur.execute("SELECT dispute_evidence_id,added_by_user_id,label,reference,created_at FROM dispute_evidence WHERE dispute_id=%s ORDER BY created_at",(dispute_id,))
        evidence=await cur.fetchall()
        await cur.execute("""SELECT a.dispute_appeal_id,a.appellant_user_id,u.full_name appellant_name,a.reason,a.created_at
             FROM dispute_appeals a JOIN users u ON u.user_id=a.appellant_user_id WHERE a.dispute_id=%s""",(dispute_id,))
        appeal=await cur.fetchone()
        await cur.execute("""SELECT d.dispute_decision_id,d.appeal_id,d.reviewer_user_id,u.full_name reviewer_name,d.outcome,d.reason,d.decided_at
             FROM dispute_decisions d JOIN users u ON u.user_id=d.reviewer_user_id WHERE d.dispute_id=%s ORDER BY d.decided_at""",(dispute_id,))
        decisions=await cur.fetchall()
    return {"responses":responses,"evidence":evidence,"appeal":appeal,"decisions":decisions}


async def insert_case(conn: AsyncConnection, *, enquiry_id: int, interaction_id: int | None, reporter_user_id: int,
                      created_by_user_id: int, reason: str, description: str, incident_at: Any, urgent: bool) -> int:
    async with conn.cursor() as cur:
        await cur.execute("""INSERT INTO disputes(enquiry_id,interaction_id,reporter_user_id,created_by_user_id,reason,description,incident_at,is_urgent_safety)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING dispute_id""",
            (enquiry_id,interaction_id,reporter_user_id,created_by_user_id,reason,description,incident_at,urgent))
        row=await cur.fetchone(); return int(row[0])


async def transition(conn: AsyncConnection, dispute_id: int, status: str) -> None:
    await conn.execute("UPDATE disputes SET status=%s WHERE dispute_id=%s",(status,dispute_id))


async def insert_evidence(conn: AsyncConnection, dispute_id: int, user_id: int, evidence: list[Any]) -> None:
    async with conn.cursor() as cur:
        for item in evidence:
            await cur.execute("INSERT INTO dispute_evidence(dispute_id,added_by_user_id,reference,label) VALUES(%s,%s,%s,%s)",
                              (dispute_id,user_id,item.reference,item.label))


async def insert_response(conn: AsyncConnection, dispute_id: int, user_id: int, text: str) -> None:
    await conn.execute("INSERT INTO dispute_responses(dispute_id,responder_user_id,response_text) VALUES(%s,%s,%s)",(dispute_id,user_id,text))


async def insert_appeal(conn: AsyncConnection, dispute_id: int, user_id: int, reason: str) -> None:
    await conn.execute("INSERT INTO dispute_appeals(dispute_id,appellant_user_id,reason) VALUES(%s,%s,%s)",(dispute_id,user_id,reason))


async def insert_decision(conn: AsyncConnection, dispute_id: int, appeal_id: int | None, admin_id: int, outcome: str, reason: str) -> None:
    await conn.execute("INSERT INTO dispute_decisions(dispute_id,appeal_id,reviewer_user_id,outcome,reason) VALUES(%s,%s,%s,%s,%s)",(dispute_id,appeal_id,admin_id,outcome,reason))


async def recipient(conn: AsyncConnection, enquiry_id: int, excluding_user_id: int) -> tuple[str,str] | None:
    async with conn.cursor() as cur:
        await cur.execute("""SELECT u.email,u.full_name FROM enquiries e JOIN parent_profiles p USING(parent_profile_id)
            JOIN tutor_profiles t USING(tutor_id) JOIN users u ON u.user_id=CASE WHEN p.user_id=%s THEN t.user_id ELSE p.user_id END
            WHERE e.enquiry_id=%s AND %s IN (p.user_id,t.user_id)""",(excluding_user_id,enquiry_id,excluding_user_id))
        return await cur.fetchone()
