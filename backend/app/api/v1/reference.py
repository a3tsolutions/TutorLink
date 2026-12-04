"""GET /reference-data and GET /reference-data/subjects. Public: no sign-in needed."""
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query, Response

from app.api.deps import PublicConn
from app.repositories import reference_data
from app.schemas.reference import LevelSubjectOut, ReferenceDataOut

router = APIRouter(tags=["reference"])

# The only values the database allows (CHECK on grades.education_level and subject_levels.education_level).
# Anything else is a mistake by the caller, so it is a 422 naming the field instead of an empty list.
EducationLevel = Literal["Schooling", "Junior College"]

# Dropdown contents change rarely; five minutes in the browser saves a request on every page.
_CACHE_FIVE_MINUTES = "public, max-age=300"


@router.get("/reference-data", response_model=ReferenceDataOut)
async def get_reference_data(response: Response, conn: PublicConn) -> dict[str, Any]:
    data = await reference_data.get_reference_data(conn)
    response.headers["Cache-Control"] = _CACHE_FIVE_MINUTES
    return data


@router.get("/reference-data/subjects", response_model=list[LevelSubjectOut])
async def list_subjects_for_level(
    conn: PublicConn,
    response: Response,
    education_level: Annotated[EducationLevel, Query()],
) -> list[dict[str, Any]]:
    rows = await reference_data.list_subjects_for_level(conn, education_level)
    response.headers["Cache-Control"] = _CACHE_FIVE_MINUTES
    return rows
