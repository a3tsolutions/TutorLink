"""Admin routes: tutor queue, documents, profile moderation and publication, review moderation.

Admins only. The four writes also refuse suspended admins; the list functions refuse them in the database (TL403).
Responses carry private document references, so they are never cached by the browser or a proxy.
"""
from typing import Annotated, Any

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response

from app.api.deps import Conn, Storage, get_app_settings, require_role
from app.core.config import Settings
from app.schemas.admin import (
    AccountStatusInput,
    AdminAccountQuery,
    AdminAccountRowOut,
    AdminDisputeQuery,
    AdminDisputeRowOut,
    AdminEnquiryQuery,
    AdminEnquiryRowOut,
    AdminPageQuery,
    AdminPendingVerificationOut,
    AdminQueueQuery,
    AdminQueueRowOut,
    AdminReviewQuery,
    AdminReviewRowOut,
    AdminTutorTrialPairOut,
    ProfileModerationInput,
    ReviewModerationInput,
    VerificationDecisionInput,
)
from app.services import admin_service
from app.services.auth_service import AuthenticatedUser
from app.schemas.disputes import (AdminDisputeCreateInput, DisputeDecisionInput, DisputeOut, DisputePageQuery)
from app.services import dispute_service
from app.schemas.common import parse_id_or_404


async def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(_no_store)])

AdminReader = Annotated[AuthenticatedUser, Depends(require_role("admin"))]
AdminWriter = Annotated[AuthenticatedUser, Depends(require_role("admin", write=True))]
# Opening a private document is a READ, but it needs an ACTIVE admin like the list functions do (they refuse suspended
# admins in the database), so it uses the same guard as the writes.
AdminActive = AdminWriter
SettingsDep = Annotated[Settings, Depends(get_app_settings)]


@router.get("/tutors", response_model=list[AdminQueueRowOut])
async def tutor_queue(query: Annotated[AdminQueueQuery, Query()], user: AdminReader, conn: Conn) -> list[dict[str, Any]]:
    return await admin_service.tutor_queue(conn, user, query)


@router.get("/verifications/pending", response_model=list[AdminPendingVerificationOut])
async def pending_verifications(
    query: Annotated[AdminPageQuery, Query()], user: AdminReader, conn: Conn
) -> list[dict[str, Any]]:
    return await admin_service.pending_verifications(conn, user, query)


@router.get("/reviews", response_model=list[AdminReviewRowOut])
async def reviews(query: Annotated[AdminReviewQuery, Query()], user: AdminReader, conn: Conn) -> list[dict[str, Any]]:
    return await admin_service.reviews(conn, user, query)


@router.get("/trial-pairs")
async def trial_pair_count(user: AdminActive, conn: Conn) -> dict[str, int]:
    return {"distinct_parent_tutor_pairs": await admin_service.trial_pair_count(conn, user)}


@router.get("/trial-pairs/tutors", response_model=list[AdminTutorTrialPairOut])
async def tutor_trial_pairs(
    query: Annotated[AdminPageQuery, Query()], user: AdminActive, conn: Conn
) -> list[dict[str, Any]]:
    return await admin_service.tutor_trial_pairs(conn, user, query)


@router.get("/verifications/{verification_id}/document")
async def verification_document(verification_id: str, user: AdminActive, conn: Conn, storage: Storage) -> dict[str, Any]:
    """Return a one-minute viewing URL after the active-admin and record ownership checks."""
    return await admin_service.verification_document_url(conn, storage, user, verification_id)


@router.patch("/verifications/{verification_id}", status_code=204)
async def decide_verification(
    verification_id: str, payload: VerificationDecisionInput, user: AdminWriter, conn: Conn
) -> Response:
    await admin_service.decide_verification(conn, user, verification_id, payload)
    return Response(status_code=204)


@router.post("/tutors/{tutor_id}/moderation", status_code=204)
async def moderate_profile(tutor_id: str, payload: ProfileModerationInput, user: AdminWriter, conn: Conn) -> Response:
    await admin_service.moderate_profile(conn, user, tutor_id, payload)
    return Response(status_code=204)


@router.post("/tutors/{tutor_id}/publish", status_code=204)
async def publish_profile(tutor_id: str, user: AdminWriter, conn: Conn) -> Response:
    await admin_service.publish_profile(conn, user, tutor_id)
    return Response(status_code=204)


@router.post("/reviews/{review_id}/moderation", status_code=204)
async def moderate_review(review_id: str, payload: ReviewModerationInput, user: AdminWriter, conn: Conn) -> Response:
    await admin_service.moderate_review(conn, user, review_id, payload)
    return Response(status_code=204)


# Accounts, enquiry overview and disputes list rows that no database function guards, so they need an ACTIVE admin
# (AdminActive) and the service checks it again.


@router.get("/accounts", response_model=list[AdminAccountRowOut])
async def accounts(query: Annotated[AdminAccountQuery, Query()], user: AdminActive, conn: Conn) -> list[dict[str, Any]]:
    return await admin_service.accounts(conn, user, query)


@router.patch("/accounts/{user_id}", status_code=204)
async def set_account_status(user_id: str, payload: AccountStatusInput, user: AdminWriter, conn: Conn) -> Response:
    await admin_service.set_account_status(conn, user, user_id, payload)
    return Response(status_code=204)


@router.get("/enquiries", response_model=list[AdminEnquiryRowOut])
async def enquiries(query: Annotated[AdminEnquiryQuery, Query()], user: AdminActive, conn: Conn) -> list[dict[str, Any]]:
    return await admin_service.enquiries(conn, user, query)


@router.get("/disputes", response_model=list[AdminDisputeRowOut])
async def disputes(query: Annotated[AdminDisputeQuery, Query()], user: AdminActive, conn: Conn) -> list[dict[str, Any]]:
    return await admin_service.disputes(conn, user, query)


@router.get("/disputes/cases", response_model=list[DisputeOut])
async def dispute_cases(query: Annotated[DisputePageQuery, Query()], user: AdminActive, conn: Conn) -> list[dict[str, Any]]:
    return await dispute_service.list_admin(conn,user,query.status,query.limit,query.offset)


@router.get("/disputes/cases/{dispute_id}", response_model=DisputeOut)
async def dispute_case(dispute_id: str,user: AdminActive,conn: Conn) -> dict[str,Any]:
    return await dispute_service.admin_case(conn,user,dispute_id)


@router.post("/disputes/enquiries/{enquiry_id}", response_model=DisputeOut, status_code=201)
async def create_dispute_from_report(enquiry_id: str,payload: AdminDisputeCreateInput,user: AdminActive,conn: Conn,settings: SettingsDep,
                                    background_tasks: BackgroundTasks) -> dict[str,Any]:
    return await dispute_service.create_admin_case(conn,user,payload.reporter_user_id,enquiry_id,payload,settings,background_tasks)


@router.post("/disputes/cases/{dispute_id}/review", status_code=204)
async def start_dispute_review(dispute_id: str,user: AdminActive,conn: Conn) -> Response:
    await dispute_service.review(conn,user,dispute_id)
    return Response(status_code=204)


@router.post("/disputes/cases/{dispute_id}/decision", status_code=204)
async def decide_dispute(dispute_id: str,payload: DisputeDecisionInput,user: AdminActive,conn: Conn) -> Response:
    await dispute_service.decide(conn,user,dispute_id,payload)
    return Response(status_code=204)


@router.post("/disputes/cases/{dispute_id}/appeals/{appeal_id}/decision", status_code=204)
async def decide_dispute_appeal(dispute_id: str,appeal_id: str,payload: DisputeDecisionInput,user: AdminActive,conn: Conn) -> Response:
    await dispute_service.decide(conn,user,dispute_id,payload,parse_id_or_404(appeal_id,"That appeal was not found."))
    return Response(status_code=204)
