import asyncio
import os
import re
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from psycopg_pool import AsyncConnectionPool
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.router import api_router
from app.core.config import Settings, get_settings
from app.core.errors import DatabaseUnavailableError, database_unavailable_handler, install_error_handlers
from app.core.storage import build_profile_photo_storage, build_storage
from app.db.connection import require_least_privilege_role, require_public_reader_role


def _configure_psycopg_event_loop() -> None:
    """Psycopg's async libpq integration needs the Selector loop on Windows."""
    if os.name == "nt" and not isinstance(asyncio.get_event_loop_policy(), asyncio.WindowsSelectorEventLoopPolicy):
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())


# Run before Uvicorn creates its asyncio loop. Setting a policy during lifespan would be too late.
_configure_psycopg_event_loop()

# Resolved at import time (not inside the lifespan) so tests that replace AsyncConnectionPool still start the app.
# A pooled connection that went stale while the database compute was suspended (Neon pauses idle computes after
# 5 minutes) is detected and replaced when it is taken from the pool, instead of failing the first request.
_CHECK_CONNECTION = AsyncConnectionPool.check_connection


# The ONLY /v1 responses that may be stored by a browser or proxy: public, read-only discovery and reference data.
# Matching is by exact method + path (never by prefix), so a new route under /v1/tutors/ or /v1/reference-data is
# private (no-store) until it is deliberately added here. Add a route here only if it is public, identical for every
# caller, and never carries anything taken from the session.
_PUBLIC_READ_METHODS = frozenset({"GET", "HEAD"})
_PUBLIC_EXACT_PATHS = frozenset({"/v1/reference-data", "/v1/reference-data/subjects", "/v1/tutors/search"})
_PUBLIC_TUTOR_PROFILE_PATH = re.compile(r"/v1/tutors/[0-9]+")  # GET /v1/tutors/{tutor_id}; ASCII digits only


def is_public_cacheable_route(method: str, path: str) -> bool:
    """True only for the explicitly public discovery and reference-data reads. Everything else is private."""
    if method not in _PUBLIC_READ_METHODS:
        return False
    return path in _PUBLIC_EXACT_PATHS or _PUBLIC_TUTOR_PROFILE_PATH.fullmatch(path) is not None


class NoStoreByDefault:
    """Every /v1 response is `Cache-Control: no-store` unless it is a SUCCESSFUL response from an explicitly public
    route (see is_public_cacheable_route).

    - Private routes (session, enquiries, tutor and admin routes, ...): no-store is forced, replacing any
      Cache-Control the route set, so a private route cannot become cacheable by accident.
    - Every error response (status >= 400), public or private: no-store is forced.
    - Public successes are left exactly as the route made them (reference data sets `public, max-age=300`).

    This must be the OUTERMOST layer of the app (see TutorLinkAPI): Starlette sends unhandled-exception 500 responses
    from ServerErrorMiddleware, which sits outside any middleware added with add_middleware."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope.get("path", "")
        if scope["type"] != "http" or not (path == "/v1" or path.startswith("/v1/")):
            await self.app(scope, receive, send)
            return
        public = is_public_cacheable_route(scope.get("method", ""), path)

        async def wrapped(message: Message) -> None:
            if message["type"] == "http.response.start" and (message["status"] >= 400 or not public):
                kept = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"cache-control"]
                message = {**message, "headers": [*kept, (b"cache-control", b"no-store")]}
            await send(message)

        await self.app(scope, receive, wrapped)


class SecurityHeaders:
    def __init__(self, app: ASGIApp, *, production: bool) -> None:
        self.app = app
        self.production = production

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        async def wrapped(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() not in {
                    b"x-content-type-options", b"x-frame-options", b"referrer-policy", b"content-security-policy",
                    b"permissions-policy", b"strict-transport-security",
                }]
                headers.extend([
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-frame-options", b"DENY"),
                    (b"referrer-policy", b"strict-origin-when-cross-origin"),
                    (b"content-security-policy", b"default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: https:; font-src 'self' data: https:; style-src 'self' 'unsafe-inline' https:; script-src 'self'; connect-src 'self' https:"),
                    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
                ])
                if self.production:
                    headers.append((b"strict-transport-security", b"max-age=31536000; includeSubDomains"))
                message = {**message, "headers": headers}
            await send(message)
        await self.app(scope, receive, wrapped)


class TutorLinkAPI(FastAPI):
    """FastAPI with NoStoreByDefault wrapped around the whole built stack, outside ServerErrorMiddleware, so even the
    500 produced for an unhandled exception passes through it. `add_middleware` cannot do this."""

    def build_middleware_stack(self) -> ASGIApp:
        return NoStoreByDefault(
            SecurityHeaders(super().build_middleware_stack(), production=getattr(self.state, "production_mode", False))
        )


def create_app(settings: Settings | None = None, *, connect_database: bool = True) -> FastAPI:
    """`connect_database=False` is for tests only: no pool is opened and routes must override `get_conn`."""
    config = settings or get_settings()

    @asynccontextmanager
    async def database_lifespan(app: FastAPI) -> AsyncIterator[None]:
        problem = config.session_secret_problem()
        if problem:
            raise RuntimeError(problem)
        unsafe = config.production_problems()
        if unsafe:
            raise RuntimeError("Unsafe production configuration: " + " ".join(unsafe))
        if not connect_database:
            app.state.db_pool = None
            app.state.public_db_pool = None
            yield
            return
        if not config.database_url:
            raise RuntimeError("DATABASE_URL must be configured before starting the API.")
        pool = AsyncConnectionPool(
            conninfo=config.database_url,
            min_size=config.database_pool_min_size,
            max_size=config.database_pool_max_size,
            timeout=config.database_pool_timeout_seconds,
            kwargs={
                "autocommit": True,
                "connect_timeout": config.database_connect_timeout_seconds,
                "prepare_threshold": None,
            },
            check=_CHECK_CONNECTION,
            open=False,
        )
        public_pool = None
        try:
            await pool.open()
            await pool.wait(timeout=config.database_connect_timeout_seconds)
            async with pool.connection() as connection:
                await require_least_privilege_role(connection)
            if config.public_database_url.strip():
                public_pool = AsyncConnectionPool(
                    conninfo=config.public_database_url,
                    min_size=config.database_pool_min_size,
                    max_size=config.database_pool_max_size,
                    timeout=config.database_pool_timeout_seconds,
                    kwargs={"autocommit": True, "connect_timeout": config.database_connect_timeout_seconds, "prepare_threshold": None},
                    check=_CHECK_CONNECTION,
                    open=False,
                )
                await public_pool.open()
                await public_pool.wait(timeout=config.database_connect_timeout_seconds)
                async with public_pool.connection() as connection:
                    await require_public_reader_role(connection)
            app.state.db_pool = pool
            app.state.public_db_pool = public_pool
            yield
        finally:
            if public_pool is not None:
                await public_pool.close()
            await pool.close()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        storage_problem = config.storage_problem()
        if storage_problem:
            raise RuntimeError(storage_problem)
        try:
            async with database_lifespan(app):
                yield
        finally:
            await app.state.storage.aclose()
            await app.state.profile_photo_storage.aclose()

    app = TutorLinkAPI(title="TutorLink API", version="0.2.0", lifespan=lifespan)
    app.state.settings = config
    app.state.production_mode = config.app_env == "production"
    app.state.storage = build_storage(config)
    app.state.profile_photo_storage = build_profile_photo_storage(config)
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
