"""Small building blocks shared by several schema files."""
from typing import Annotated

import re

from pydantic import Field

from app.core.errors import AppError

MAX_BIGINT = 2**63 - 1

# A bigint id coming IN from the browser (query string or body): a positive integer that fits PostgreSQL's bigint.
BigintId = Annotated[int, Field(ge=1, le=MAX_BIGINT)]

_ID_TEXT = re.compile(r"^[0-9]{1,19}$")


def parse_id_or_404(raw: str, message: str) -> int:
    """An id in the URL that cannot exist (not a number, zero, too large) is 'not found', never a validation error."""
    if _ID_TEXT.match(raw):
        value = int(raw)
        if 1 <= value <= MAX_BIGINT:
            return value
    raise AppError(404, "not_found", message)
