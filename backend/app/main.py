from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from psycopg_pool import AsyncConnectionPool

from app.api.router import api_router
from app.core.config import Settings, get_settings
from app.core.errors import DatabaseUnavailableError, database_unavailable_handler, install_error_handlers
from app.core.ratelimit import FailureThrottle


def create_app(settings: Settings | None = None, *, connect_database: bool = True) -> FastAPI:
    """`connect_database=False` is for tests only: no pool is opened and routes must override `get_conn`."""
    config = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        problem = config.session_secret_problem()
        if problem:
            raise RuntimeError(problem)
        if not connect_database:
            app.state.db_pool = None
            yield
            return
        if not config.database_url:
            raise RuntimeError("DATABASE_URL must be configured before starting the API.")
        pool = AsyncConnectionPool(
            conninfo=config.database_url,
            min_size=config.database_pool_min_size,
            max_size=config.database_pool_max_size,
            timeout=config.database_pool_timeout_seconds,
            kwargs={"autocommit": True, "connect_timeout": config.database_connect_timeout_seconds},
            open=False,
        )
        try:
            await pool.open()
            await pool.wait(timeout=config.database_connect_timeout_seconds)
            app.state.db_pool = pool
            yield
        finally:
            await pool.close()

    app = FastAPI(title="TutorLink API", version="0.2.0", lifespan=lifespan)
    app.state.settings = config
    app.state.login_throttle_by_email = FailureThrottle(config.login_max_attempts_per_email, config.login_window_seconds)
    app.state.login_throttle_by_ip = FailureThrottle(config.login_max_attempts_per_ip, config.login_window_seconds)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Accept", "Content-Type"],
    )
    install_error_handlers(app)
    app.add_exception_handler(DatabaseUnavailableError, database_unavailable_handler)
    app.include_router(api_router)
    return app


app = create_app()
