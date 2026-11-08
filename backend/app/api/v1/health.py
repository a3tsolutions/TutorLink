import logging

from fastapi import APIRouter, Request
from psycopg import Error as PsycopgError
from psycopg_pool import PoolTimeout

from app.core.errors import DatabaseUnavailableError
from app.db.connection import get_connection

logger = logging.getLogger(__name__)
router = APIRouter(tags=["health"])


@router.get("/health")
async def health(request: Request) -> dict[str, str]:
    try:
        async with get_connection(request) as connection:
            await connection.execute("SELECT 1")
    except (PsycopgError, PoolTimeout) as exc:
        logger.exception("Database health check failed")
        raise DatabaseUnavailableError from exc
    return {"status": "ok"}
