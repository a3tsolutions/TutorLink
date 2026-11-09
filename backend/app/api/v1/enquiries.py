"""Enquiry inbox, thread and the parent/tutor actions on an enquiry.

Reads work for a parent or a tutor. Writes also refuse suspended accounts. Admins have no enquiry access here.
"""
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response

from app.api.deps import Conn, require_role
from app.schemas.enquiries import (
    CreateEnquiryInput,
    EnquiryCreatedOut,
    EnquiryThreadOut,
    InboxQuery,
    InboxRowOut,
    RespondInput,
)
from app.services import enquiry_service
from app.services.auth_service import AuthenticatedUser

router = APIRouter(tags=["enquiries"])

PartyReader = Annotated[AuthenticatedUser, Depends(require_role("parent", "tutor"))]
PartyWriter = Annotated[AuthenticatedUser, Depends(require_role("parent", "tutor", write=True))]
ParentWriter = Annotated[AuthenticatedUser, Depends(require_role("parent", write=True))]


@router.get("/me/enquiries", response_model=list[InboxRowOut])
async def inbox(query: Annotated[InboxQuery, Query()], user: PartyReader, conn: Conn) -> list[dict[str, Any]]:
    return await enquiry_service.inbox(conn, user, query)


@router.get("/me/enquiries/{enquiry_id}", response_model=EnquiryThreadOut)
async def thread(enquiry_id: str, user: PartyReader, conn: Conn) -> dict[str, Any]:
    return await enquiry_service.thread(conn, user, enquiry_id)


@router.post("/enquiries", response_model=EnquiryCreatedOut, status_code=201)
async def create_enquiry(payload: CreateEnquiryInput, user: ParentWriter, conn: Conn) -> dict[str, int]:
    return {"enquiry_id": await enquiry_service.create(conn, user, payload)}


@router.post("/enquiries/{enquiry_id}/responses", status_code=204)
async def respond(enquiry_id: str, payload: RespondInput, user: PartyWriter, conn: Conn) -> Response:
    await enquiry_service.respond(conn, user, enquiry_id, payload)
    return Response(status_code=204)


@router.post("/enquiries/{enquiry_id}/withdraw", status_code=204)
async def withdraw(enquiry_id: str, user: ParentWriter, conn: Conn) -> Response:
    await enquiry_service.withdraw(conn, user, enquiry_id)
    return Response(status_code=204)


@router.post("/enquiries/{enquiry_id}/close", status_code=204)
async def close(enquiry_id: str, user: PartyWriter, conn: Conn) -> Response:
    await enquiry_service.close(conn, user, enquiry_id)
    return Response(status_code=204)
