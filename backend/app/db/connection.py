from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Request
from psycopg import AsyncConnection
from psycopg.pq import TransactionStatus


@asynccontextmanager
async def get_connection(request: Request) -> AsyncIterator[AsyncConnection]:
    pool = request.app.state.db_pool
    async with pool.connection() as connection:
        yield connection


async def get_conn(request: Request) -> AsyncIterator[AsyncConnection]:
    """FastAPI dependency: one pooled connection per request.

    The pool uses autocommit, so plain reads need no transaction. Every multi-statement write
    wraps itself in ``async with conn.transaction():`` so it is committed before the response is sent.
    """
    async with request.app.state.db_pool.connection() as connection:
        yield connection


async def get_public_conn(request: Request) -> AsyncIterator[AsyncConnection]:
    pool = getattr(request.app.state, "public_db_pool", None)
    if pool is None:
        from app.core.errors import AppError
        raise AppError(503, "public_database_unavailable", "Public discovery is temporarily unavailable.")
    async with pool.connection() as connection:
        yield connection


def require_transaction(conn: AsyncConnection) -> None:
    """Row locks (SELECT ... FOR UPDATE) only last until the end of the transaction. On the autocommit pool a lock taken
    outside ``conn.transaction()`` is released the moment the statement finishes and protects nothing, so refuse to run."""
    if conn.info.transaction_status == TransactionStatus.IDLE:
        raise RuntimeError("This statement takes a row lock and must run inside `async with conn.transaction():`.")


async def require_least_privilege_role(conn: AsyncConnection) -> None:
    """Refuse to start with a PostgreSQL superuser or Neon's inherited administrator role.

    Neon project roles can inherit `neon_superuser` without having `rolsuper` set themselves, so
    checking only the role flag would allow an over-privileged application connection.
    """
    cursor = await conn.execute(
        """
        SELECT r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls,
               CASE WHEN to_regrole('neon_superuser') IS NULL THEN false
                    ELSE pg_has_role(r.oid, to_regrole('neon_superuser'), 'MEMBER') END
          FROM pg_roles AS r
         WHERE r.rolname = current_user
        """
    )
    privileges = await cursor.fetchone()
    if privileges is None or any(privileges):
        raise RuntimeError(
            "DATABASE_URL must authenticate as a least-privilege application role, not a database administrator."
        )


async def require_public_reader_role(conn: AsyncConnection) -> None:
    cursor = await conn.execute("""
        SELECT current_user,
          CASE WHEN to_regrole('tutorlink_public_reader') IS NULL THEN false
               ELSE pg_has_role(current_user, 'tutorlink_public_reader', 'MEMBER') END,
          CASE WHEN to_regrole('tutorlink_backend') IS NULL THEN false
               ELSE pg_has_role(current_user, 'tutorlink_backend', 'MEMBER') END,
          CASE WHEN to_regrole('tutorlink_owner') IS NULL THEN false
               ELSE pg_has_role(current_user, 'tutorlink_owner', 'MEMBER') END,
          (SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls FROM pg_roles WHERE rolname=current_user)
    """)
    row = await cursor.fetchone()
    if not row or not row[1] or row[2] or row[3] or row[4]:
        raise RuntimeError("PUBLIC_DATABASE_URL must use a dedicated non-admin login that inherits tutorlink_public_reader only.")
