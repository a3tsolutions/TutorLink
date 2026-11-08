from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Request
from psycopg import AsyncConnection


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
