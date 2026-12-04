"""GET /tutors/search and GET /tutors/{id}. Public: no sign-in needed, never a 401."""
from typing import Annotated, Any

from fastapi import APIRouter, Query

from app.api.deps import PublicConn
from app.schemas.tutors import PublicTutorProfileOut, SearchQuery, TutorSearchRowOut
from app.services import discovery_service

router = APIRouter(prefix="/tutors", tags=["discovery"])


# "/search" must be declared before "/{tutor_id}" or the word "search" would be read as an id.
@router.get("/search", response_model=list[TutorSearchRowOut])
async def search_tutors(query: Annotated[SearchQuery, Query()], conn: PublicConn) -> list[dict[str, Any]]:
    return await discovery_service.search(conn, query)


@router.get("/{tutor_id}", response_model=PublicTutorProfileOut)
async def get_public_tutor_profile(tutor_id: str, conn: PublicConn) -> dict[str, Any]:
    return await discovery_service.get_public_profile(conn, tutor_id)
