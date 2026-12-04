"""The signed-in parent's students and contact preference. Identity comes only from the session cookie."""
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response

from app.api.deps import Conn, require_role
from app.schemas.reviews import MyReviewRowOut, MyReviewsQuery
from app.schemas.students import ContactMethodInput, StudentCreatedOut, StudentInput, StudentRowOut
from app.services import parent_service
from app.services.auth_service import AuthenticatedUser

router = APIRouter(prefix="/me", tags=["parent"])

ParentReader = Annotated[AuthenticatedUser, Depends(require_role("parent"))]
ParentWriter = Annotated[AuthenticatedUser, Depends(require_role("parent", write=True))]


@router.get("/students", response_model=list[StudentRowOut])
async def list_students(user: ParentReader, conn: Conn) -> list[dict[str, Any]]:
    return await parent_service.list_students(conn, user)


@router.post("/students", response_model=StudentCreatedOut, status_code=201)
async def create_student(payload: StudentInput, user: ParentWriter, conn: Conn) -> dict[str, int]:
    return {"student_id": await parent_service.create_student(conn, user, payload)}


@router.put("/students/{student_id}", status_code=204)
async def update_student(student_id: str, payload: StudentInput, user: ParentWriter, conn: Conn) -> Response:
    await parent_service.update_student(conn, user, student_id, payload)
    return Response(status_code=204)


@router.delete("/students/{student_id}", status_code=204)
async def delete_student(student_id: str, user: ParentWriter, conn: Conn) -> Response:
    await parent_service.delete_student(conn, user, student_id)
    return Response(status_code=204)


@router.get("/reviews", response_model=list[MyReviewRowOut])
async def list_my_reviews(
    query: Annotated[MyReviewsQuery, Query()], user: ParentReader, conn: Conn
) -> list[dict[str, Any]]:
    """Only the signed-in parent's own reviews. There is no id in the URL or the query to tamper with."""
    return await parent_service.list_my_reviews(conn, user, query)


@router.patch("/parent-profile", status_code=204)
async def set_contact_method(payload: ContactMethodInput, user: ParentWriter, conn: Conn) -> Response:
    await parent_service.set_contact_method(conn, user, payload)
    return Response(status_code=204)
