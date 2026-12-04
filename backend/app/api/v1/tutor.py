"""The signed-in tutor's own dashboard, profile, offerings, languages and service areas.

Tutors only; writes also refuse suspended accounts. Parents and admins get 403.
"""
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response
from starlette.datastructures import FormData, UploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.deps import Conn, ProfilePhotos, Storage, require_role
from app.core.errors import AppError
from app.schemas.tutor import (
    EditableFeeOptionOut,
    EditableSlotOut,
    FeeOptionActiveInput,
    FeeOptionInput,
    LanguagesInput,
    OfferingChangeInput,
    ProfilePhotoOut,
    ProfileStatusOut,
    RowsChangedOut,
    ServiceAreasInput,
    SlotInput,
    SlotRetireInput,
    TutorDashboardOut,
    TutorProfileForEditOut,
    TutorProfilePatch,
    VerificationInput,
)
from app.schemas.tutors import OfferingRowOut
from app.services import profile_photo_service, tutor_listing_service, tutor_service
from app.services.auth_service import AuthenticatedUser

router = APIRouter(prefix="/me/tutor", tags=["tutor"])

TutorReader = Annotated[AuthenticatedUser, Depends(require_role("tutor"))]
TutorWriter = Annotated[AuthenticatedUser, Depends(require_role("tutor", write=True))]


@router.get("/dashboard", response_model=TutorDashboardOut)
async def dashboard(user: TutorReader, conn: Conn) -> dict[str, Any]:
    return await tutor_service.dashboard(conn, user)


@router.get("/profile", response_model=TutorProfileForEditOut)
async def profile_for_edit(user: TutorReader, conn: Conn) -> dict[str, Any]:
    return await tutor_service.profile_for_edit(conn, user)


@router.patch("/profile", response_model=ProfileStatusOut)
async def update_profile(payload: TutorProfilePatch, user: TutorWriter, conn: Conn) -> dict[str, str]:
    return {"profile_status": await tutor_service.update_profile(conn, user, payload)}


@router.post("/submit", response_model=ProfileStatusOut)
async def submit_for_review(user: TutorWriter, conn: Conn) -> dict[str, str]:
    return {"profile_status": await tutor_service.submit_for_review(conn, user)}


@router.get("/offerings", response_model=list[OfferingRowOut])
async def offering_rows(user: TutorReader, conn: Conn) -> list[dict[str, Any]]:
    return await tutor_service.offering_rows(conn, user)


@router.post("/offerings", response_model=RowsChangedOut)
async def add_offerings(payload: OfferingChangeInput, user: TutorWriter, conn: Conn) -> dict[str, int]:
    return {"rows_changed": await tutor_service.add_offerings(conn, user, payload)}


@router.post("/offerings/remove", response_model=RowsChangedOut)
async def remove_offerings(payload: OfferingChangeInput, user: TutorWriter, conn: Conn) -> dict[str, int]:
    return {"rows_changed": await tutor_service.remove_offerings(conn, user, payload)}


@router.put("/languages", status_code=204)
async def set_languages(payload: LanguagesInput, user: TutorWriter, conn: Conn) -> Response:
    await tutor_service.set_languages(conn, user, payload)
    return Response(status_code=204)


@router.put("/service-areas", status_code=204)
async def set_service_areas(payload: ServiceAreasInput, user: TutorWriter, conn: Conn) -> Response:
    await tutor_service.set_service_areas(conn, user, payload)
    return Response(status_code=204)


@router.post("/fee-options", response_model=EditableFeeOptionOut, status_code=201)
async def add_fee_option(payload: FeeOptionInput, user: TutorWriter, conn: Conn) -> dict[str, Any]:
    return await tutor_listing_service.add_fee_option(conn, user, payload)


@router.patch("/fee-options/{fee_option_id}", status_code=204)
async def set_fee_option_active(
    fee_option_id: str, payload: FeeOptionActiveInput, user: TutorWriter, conn: Conn
) -> Response:
    await tutor_listing_service.set_fee_option_active(conn, user, fee_option_id, payload)
    return Response(status_code=204)


@router.post("/availability", response_model=EditableSlotOut, status_code=201)
async def add_slot(payload: SlotInput, user: TutorWriter, conn: Conn) -> dict[str, Any]:
    return await tutor_listing_service.add_slot(conn, user, payload)


@router.patch("/availability/{availability_id}", status_code=204)
async def retire_slot(availability_id: str, payload: SlotRetireInput, user: TutorWriter, conn: Conn) -> Response:
    await tutor_listing_service.retire_slot(conn, user, availability_id, payload)
    return Response(status_code=204)


@router.post("/verifications", status_code=204)
async def submit_verification(payload: VerificationInput, user: TutorWriter, conn: Conn) -> Response:
    await tutor_listing_service.submit_verification(conn, user, payload)
    return Response(status_code=204)


# A multipart body is the file plus a little framing (boundaries, part headers, the type field).
_MULTIPART_OVERHEAD = 16 * 1024
_VERIFICATION_TYPES = ("identity", "qualification")


def _file_problem(field: str, message: str) -> AppError:
    return AppError(422, "validation", message, {field: message})


async def _bounded_multipart_form(request: Request, max_body_bytes: int, error_message: str) -> FormData:
    """Limit bytes as ASGI delivers them, before Starlette's multipart parser sees them.

    Content-Length is only an early-rejection optimization: clients can omit it and stream the body.
    Starlette's multipart parser closes partial temporary files if its stream raises.
    """
    received = 0

    async def receive_with_limit():
        nonlocal received
        message = await request.receive()
        if message["type"] == "http.request":
            received += len(message.get("body", b""))
            if received > max_body_bytes:
                raise _file_problem("file", tutor_listing_service.too_large_message(max_body_bytes - _MULTIPART_OVERHEAD))
        return message

    bounded_request = Request(request.scope, receive=receive_with_limit)
    try:
        # The endpoint accepts exactly one file and one small, non-file field (verification_type).
        return await bounded_request.form(max_files=1, max_fields=1)
    except StarletteHTTPException as exc:
        # Starlette reports multipart limit and parse errors as HTTP 400. Keep this endpoint's
        # established structured validation response instead of leaking a framework response.
        if exc.status_code == 400:
            raise _file_problem("file", error_message) from exc
        raise


@router.post("/verifications/upload", status_code=204)
async def upload_verification(request: Request, user: TutorWriter, conn: Conn, storage: Storage) -> Response:
    """Multipart form: `verification_type` ('identity' or 'qualification') and `file` (a PDF, JPG or PNG).

    The form is read here, by hand, AFTER the guards above have run. FastAPI parses declared form fields before it
    resolves dependencies, so declaring them would let a signed-out caller make the server read a large body first.
    The ASGI stream is capped before multipart parsing; Content-Length is only an early-rejection optimization."""
    limit = request.app.state.settings.verification_max_bytes
    max_body_bytes = limit + _MULTIPART_OVERHEAD
    declared = request.headers.get("content-length", "")
    try:
        declared_length = int(declared)
    except ValueError:
        declared_length = None
    if declared_length is not None and declared_length > max_body_bytes:
        raise _file_problem("file", tutor_listing_service.too_large_message(limit))
    form = await _bounded_multipart_form(request, max_body_bytes, "Submit one file and its verification type only.")
    try:
        verification_type = form.get("verification_type")
        upload = form.get("file")
        if verification_type not in _VERIFICATION_TYPES:
            raise _file_problem("verification_type", "Choose identity or qualification.")
        if not isinstance(upload, UploadFile):
            raise _file_problem("file", "Choose a file to upload.")
        data = await upload.read(limit + 1)  # one byte more than allowed, so "too large" is detected without reading all
    finally:
        await form.close()
    await tutor_listing_service.upload_verification_document(
        conn, storage, user, verification_type=str(verification_type), data=data, max_bytes=limit
    )
    return Response(status_code=204)


@router.post("/profile/photo", response_model=ProfilePhotoOut)
async def upload_profile_photo(request: Request, user: TutorWriter, conn: Conn, storage: ProfilePhotos) -> dict[str, Any]:
    limit = request.app.state.settings.profile_photo_max_bytes
    max_body_bytes = limit + _MULTIPART_OVERHEAD
    try:
        declared_length = int(request.headers.get("content-length", ""))
    except ValueError:
        declared_length = None
    if declared_length is not None and declared_length > max_body_bytes:
        raise _file_problem("file", f"Choose an image no larger than {limit // 1_000_000} MB.")
    form = await _bounded_multipart_form(request, max_body_bytes, "Submit one image file only.")
    try:
        upload = form.get("file")
        if set(form.keys()) != {"file"} or not isinstance(upload, UploadFile):
            raise _file_problem("file", "Choose one JPEG or PNG image.")
        data = await upload.read(limit + 1)
    finally:
        await form.close()
    return await profile_photo_service.upload_profile_photo(conn, storage, user, data=data, max_bytes=limit)


@router.delete("/profile/photo", response_model=ProfilePhotoOut)
async def delete_profile_photo(user: TutorWriter, conn: Conn, storage: ProfilePhotos) -> dict[str, Any]:
    return await profile_photo_service.delete_profile_photo(conn, storage, user)
