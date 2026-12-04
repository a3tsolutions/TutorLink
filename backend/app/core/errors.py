import logging
from collections.abc import Mapping
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg import Error as PsycopgError
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)

SQLSTATE_RESPONSES: dict[str, tuple[int, str, str]] = {
    "23514": (422, "business_rule", "A database rule prevented this operation."),
    "23001": (409, "dependency", "This change is blocked by a dependency."),
    "23505": (409, "duplicate", "That record already exists."),
    "23503": (400, "invalid_reference", "A referenced record is invalid."),
    "23P01": (409, "overlap", "The requested time overlaps another availability slot."),
    "22023": (400, "invalid_argument", "A request value is invalid."),
    "22001": (400, "too_long", "A request value is too long."),
    "TL403": (403, "forbidden", "You do not have permission to do that."),
    "TL404": (404, "not_found", "The requested record was not found or is not available to you."),
    "42501": (500, "internal", "An internal database permission error occurred."),
}

HTTP_RESPONSES: dict[int, tuple[str, str]] = {
    400: ("invalid_request", "The request is invalid."),
    401: ("unauthenticated", "Authentication is required."),
    403: ("forbidden", "You do not have permission to do that."),
    404: ("not_found", "The requested resource was not found."),
    409: ("conflict", "The request conflicts with the current state."),
    422: ("validation", "Request validation failed."),
    429: ("rate_limited", "Too many requests. Please wait a moment and try again."),
}


class AppError(Exception):
    """A deliberate, user-safe API error. The message is shown to people, so keep it readable."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        fields: Mapping[str, str] | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.fields = dict(fields) if fields else None
        self.headers = dict(headers) if headers else None


def error_response(
    status_code: int,
    code: str,
    message: str,
    fields: Mapping[str, str] | None = None,
    headers: Mapping[str, str] | None = None,
) -> JSONResponse:
    error: dict[str, Any] = {"code": code, "message": message}
    if fields:
        error["fields"] = dict(fields)
    return JSONResponse(status_code=status_code, content={"error": error}, headers=dict(headers) if headers else None)


def clean_validation_message(message: str) -> str:
    """Pydantic prefixes messages from our own validators with 'Value error, '; people should not see that."""
    return message.removeprefix("Value error, ")


# SQLSTATEs under which OUR triggers and functions raise messages written for people (23514 check_violation,
# 23001 restrict_violation, 22023 invalid_parameter_value). A plain constraint failure carries a constraint name
# and keeps the generic message.
_READABLE_RULE_SQLSTATES = frozenset({"23514", "23001", "22023"})


def _rule_message(error: PsycopgError) -> str | None:
    """The readable text of a business rule raised by one of OUR triggers (RAISE EXCEPTION ... check_violation).

    The database description says these messages are written for people. A plain CHECK constraint failure also
    uses 23514 but carries a constraint name and engine wording, so it keeps the generic message.
    """
    diag = getattr(error, "diag", None)
    if getattr(diag, "constraint_name", None):
        return None
    text = getattr(diag, "message_primary", None)
    if isinstance(text, str) and text.strip() and len(text) <= 300:
        return text.strip()
    return None


def sqlstate_response(error: PsycopgError) -> JSONResponse:
    sqlstate = getattr(getattr(error, "diag", None), "sqlstate", None) or getattr(error, "sqlstate", None)
    mapped = SQLSTATE_RESPONSES.get(sqlstate)
    if mapped is None:
        logger.error(
            "Unhandled PostgreSQL error (SQLSTATE %s)",
            sqlstate,
            exc_info=(type(error), error, error.__traceback__),
        )
        return error_response(500, "internal", "An internal server error occurred.")
    status_code, code, message = mapped
    if sqlstate in _READABLE_RULE_SQLSTATES:
        message = _rule_message(error) or message
    if status_code >= 500:
        logger.error(
            "PostgreSQL operation failed (SQLSTATE %s)",
            sqlstate,
            exc_info=(type(error), error, error.__traceback__),
        )
    return error_response(status_code, code, message)


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
        fields = {
            ".".join(str(part) for part in error["loc"] if part not in ("body", "query", "path")): clean_validation_message(
                str(error["msg"])
            )
            for error in exc.errors()
        }
        return error_response(422, "validation", "Request validation failed.", fields)

    @app.exception_handler(AppError)
    async def app_error_handler(_: Request, exc: AppError) -> JSONResponse:
        return error_response(exc.status_code, exc.code, exc.message, exc.fields, exc.headers)

    @app.exception_handler(PsycopgError)
    async def postgres_error_handler(_: Request, exc: PsycopgError) -> JSONResponse:
        return sqlstate_response(exc)

    @app.exception_handler(StarletteHTTPException)
    async def http_error_handler(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code, message = HTTP_RESPONSES.get(
            exc.status_code,
            ("http_error", "The request could not be completed."),
        )
        return error_response(exc.status_code, code, message)

    @app.exception_handler(Exception)
    async def unexpected_error_handler(_: Request, exc: Exception) -> JSONResponse:
        logger.error(
            "Unhandled application error",
            exc_info=(type(exc), exc, exc.__traceback__),
        )
        return error_response(500, "internal", "An internal server error occurred.")


class DatabaseUnavailableError(Exception):
    pass


async def database_unavailable_handler(_: Request, __: DatabaseUnavailableError) -> JSONResponse:
    return error_response(503, "database_unavailable", "The database is temporarily unavailable.")
