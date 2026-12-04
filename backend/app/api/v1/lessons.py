"""Cancellation requests, lessons and reviews on an enquiry.

Parents and tutors only; writes also refuse suspended accounts. Admins have no access here.
"""
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Response

from app.api.deps import Conn, get_app_settings, require_role
from app.core.config import Settings
from app.schemas.lessons import (
    CancellationDecisionInput,
    CancellationRequestInput,
    InteractionCreatedOut,
    ReportInteractionInput,
    ReviewCreatedOut,
    ReviewInput,
    UpdateInteractionStatusInput,
    TrialOutcomeInput,
    TrialScheduleInput,
)
from app.services import lesson_service
from app.services.auth_service import AuthenticatedUser
from app.schemas.disputes import DisputeCreateInput, DisputeOut, DisputeResponseInput, DisputeAppealInput

router = APIRouter(tags=["lessons"])

PartyWriter = Annotated[AuthenticatedUser, Depends(require_role("parent", "tutor", write=True))]
PartyReader = Annotated[AuthenticatedUser, Depends(require_role("parent", "tutor"))]
SettingsDep = Annotated[Settings, Depends(get_app_settings)]
ParentWriter = Annotated[AuthenticatedUser, Depends(require_role("parent", write=True))]


@router.post("/enquiries/{enquiry_id}/cancellation-requests", status_code=204)
async def request_cancellation(
    enquiry_id: str, payload: CancellationRequestInput, user: PartyWriter, conn: Conn
) -> Response:
    await lesson_service.request_cancellation(conn, user, enquiry_id, payload)
    return Response(status_code=204)


@router.post("/cancellation-requests/{request_id}/decision", status_code=204)
async def decide_cancellation(
    request_id: str, payload: CancellationDecisionInput, user: PartyWriter, conn: Conn
) -> Response:
    await lesson_service.decide_cancellation(conn, user, request_id, payload)
    return Response(status_code=204)


@router.post("/enquiries/{enquiry_id}/interactions", response_model=InteractionCreatedOut, status_code=201)
async def report_interaction(
    enquiry_id: str, payload: ReportInteractionInput, user: PartyWriter, conn: Conn
) -> dict[str, int]:
    return {"interaction_id": await lesson_service.report_interaction(conn, user, enquiry_id, payload)}


@router.post("/enquiries/{enquiry_id}/trial-schedule", response_model=InteractionCreatedOut, status_code=201)
async def propose_trial_schedule(enquiry_id: str, payload: TrialScheduleInput, user: PartyWriter, conn: Conn) -> dict[str, int]:
    return {"interaction_id": await lesson_service.propose_trial_schedule(conn, user, enquiry_id, payload)}


@router.patch("/interactions/{interaction_id}/trial-schedule", status_code=204)
async def replace_trial_schedule(interaction_id: str, payload: TrialScheduleInput, user: PartyWriter, conn: Conn) -> Response:
    await lesson_service.replace_trial_schedule(conn, user, interaction_id, payload)
    return Response(status_code=204)


@router.post("/interactions/{interaction_id}/trial-schedule/confirm", status_code=204)
async def confirm_trial_schedule(interaction_id: str, user: PartyWriter, conn: Conn) -> Response:
    await lesson_service.confirm_trial_schedule(conn, user, interaction_id)
    return Response(status_code=204)


@router.post("/interactions/{interaction_id}/trial-outcome", status_code=204)
async def record_trial_outcome(interaction_id: str, payload: TrialOutcomeInput, user: PartyWriter, conn: Conn) -> Response:
    await lesson_service.record_trial_outcome(conn, user, interaction_id, payload)
    return Response(status_code=204)


@router.patch("/interactions/{interaction_id}", status_code=204)
async def update_interaction_status(
    interaction_id: str, payload: UpdateInteractionStatusInput, user: PartyWriter, conn: Conn
) -> Response:
    await lesson_service.update_interaction_status(conn, user, interaction_id, payload)
    return Response(status_code=204)


@router.post("/interactions/{interaction_id}/confirm", status_code=204)
async def confirm_interaction(interaction_id: str, user: PartyWriter, conn: Conn) -> Response:
    await lesson_service.confirm_interaction(conn, user, interaction_id)
    return Response(status_code=204)


@router.post("/enquiries/{enquiry_id}/disputes", response_model=DisputeOut, status_code=201)
async def create_dispute(enquiry_id: str, payload: DisputeCreateInput, user: PartyWriter, conn: Conn, settings: SettingsDep,
                         background_tasks: BackgroundTasks) -> dict:
    return await lesson_service.create_dispute(conn, user, enquiry_id, payload, settings, background_tasks)


@router.get("/enquiries/{enquiry_id}/disputes", response_model=list[DisputeOut])
async def list_my_disputes(enquiry_id: str, user: PartyReader, conn: Conn) -> list[dict]:
    return await lesson_service.my_disputes(conn, user, enquiry_id)


@router.post("/interactions/{interaction_id}/dispute", response_model=DisputeOut, status_code=201)
async def dispute_interaction(interaction_id: str, payload: DisputeCreateInput, user: PartyWriter, conn: Conn, settings: SettingsDep,
                              background_tasks: BackgroundTasks) -> dict:
    return await lesson_service.create_dispute_for_interaction(conn, user, interaction_id, payload, settings, background_tasks)


@router.post("/disputes/{dispute_id}/responses", status_code=204)
async def respond_to_dispute(dispute_id: str, payload: DisputeResponseInput, user: PartyWriter, conn: Conn, settings: SettingsDep,
                             background_tasks: BackgroundTasks) -> Response:
    await lesson_service.respond_to_dispute(conn, user, dispute_id, payload, settings, background_tasks)
    return Response(status_code=204)


@router.post("/disputes/{dispute_id}/appeals", status_code=204)
async def appeal_dispute(dispute_id: str, payload: DisputeAppealInput, user: PartyWriter, conn: Conn, settings: SettingsDep,
                         background_tasks: BackgroundTasks) -> Response:
    await lesson_service.appeal_dispute(conn, user, dispute_id, payload, settings, background_tasks)
    return Response(status_code=204)


@router.post("/disputes/{dispute_id}/withdraw", status_code=204)
async def withdraw_dispute(dispute_id: str, user: PartyWriter, conn: Conn) -> Response:
    await lesson_service.withdraw_dispute(conn, user, dispute_id)
    return Response(status_code=204)


@router.post("/interactions/{interaction_id}/review", response_model=ReviewCreatedOut, status_code=201)
async def write_review(interaction_id: str, payload: ReviewInput, user: ParentWriter, conn: Conn) -> dict[str, int]:
    return {"review_id": await lesson_service.write_review(conn, user, interaction_id, payload)}
