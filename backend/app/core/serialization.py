"""API boundary conventions shared with the frontend (see frontend src/api/ids.ts).

PostgreSQL ids are bigint. JavaScript numbers are only exact up to 2**53 - 1, so every id leaves the
API as a JSON string. `Id` accepts the integer a database driver returns and serialises it as text.
"""
from typing import Annotated

from pydantic import BeforeValidator


def _id_to_str(value: object) -> object:
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    return value


Id = Annotated[str, BeforeValidator(_id_to_str)]
