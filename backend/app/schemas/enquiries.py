"""Enquiry inbox, thread and the write bodies. Field names are the database column names.

Response models are allow-lists. No email, phone or contact preference of the other party can appear here,
because parents and tutors talk only through enquiry messages.
"""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.serialization import Id
from app.schemas.common import BigintId

EnquiryStatus = Literal["Pending", "Accepted", "Declined", "Cancelled", "Closed"]
ResponseType = Literal["Accepted", "Declined", "Message"]

PAGE_SIZE_DEFAULT = 20
PAGE_SIZE_MAX = 100
OFFSET_MAX = 100_000
MESSAGE_MAX_LENGTH = 2000
MAX_ENQUIRY_SUBJECTS = 30


def _clean_text(value: str | None) -> str | None:
    if value is None:
        return None
    text = value.strip()
    return text or None


class InboxQuery(BaseModel):
    status: EnquiryStatus | None = None
    limit: int = PAGE_SIZE_DEFAULT
    offset: int = 0

    @field_validator("limit")
    @classmethod
    def _clamp_limit(cls, value: int) -> int:
        return min(max(value, 1), PAGE_SIZE_MAX)

    @field_validator("offset")
    @classmethod
    def _clamp_offset(cls, value: int) -> int:
        return min(max(value, 0), OFFSET_MAX)


class CreateEnquiryInput(BaseModel):
    """parent_profile_id is never accepted: it comes from the session."""

    model_config = ConfigDict(extra="forbid")

    tutor_id: BigintId
    student_id: BigintId
    subject_ids: list[BigintId] = Field(min_length=1, max_length=MAX_ENQUIRY_SUBJECTS)
    message: str

    @field_validator("subject_ids")
    @classmethod
    def _unique_subjects(cls, value: list[int]) -> list[int]:
        return list(dict.fromkeys(value))

    @field_validator("message")
    @classmethod
    def _message(cls, value: str) -> str:
        text = value.strip()
        if not text:
            raise ValueError("Write a message to the tutor.")
        if len(text) > MESSAGE_MAX_LENGTH:
            raise ValueError(f"Use at most {MESSAGE_MAX_LENGTH} characters.")
        return text


class RespondInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    response_type: ResponseType
    response_text: str | None = None

    @field_validator("response_text")
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        text = _clean_text(value)
        if text is not None and len(text) > MESSAGE_MAX_LENGTH:
            raise ValueError(f"Use at most {MESSAGE_MAX_LENGTH} characters.")
        return text


class EnquiryCreatedOut(BaseModel):
    enquiry_id: Id


class InboxRowOut(BaseModel):
    enquiry_id: Id
    my_role: Literal["parent", "tutor"]
    status: EnquiryStatus
    message: str
    created_at: datetime
    updated_at: datetime
    student_id: Id
    student_name: str | None = None
    board_name: str
    grade_name: str
    tutor_id: Id
    tutor_name: str
    parent_name: str
    other_party_name: str
    subjects: list[str]
    last_response_type: ResponseType | None = None
    last_response_text: str | None = None
    last_response_at: datetime | None = None
    pending_cancellation: bool


class ThreadEnquiryOut(BaseModel):
    enquiry_id: Id
    status: EnquiryStatus
    message: str
    created_at: datetime
    updated_at: datetime
    student_id: Id
    student_name: str | None = None
    board_name: str
    grade_name: str
    tutor_id: Id
    tutor_name: str
    parent_name: str
    my_role: Literal["parent", "tutor"]


class ThreadSubjectOut(BaseModel):
    subject_id: Id
    subject_name: str


class ThreadResponseOut(BaseModel):
    response_id: Id
    responder_user_id: Id
    responder_name: str
    response_type: ResponseType
    response_text: str | None = None
    created_at: datetime


class ThreadCancellationOut(BaseModel):
    cancellation_request_id: Id
    requested_by_user_id: Id
    status: Literal["Pending", "Confirmed", "Rejected"]
    reason: str | None = None
    requested_at: datetime
    responded_by_user_id: Id | None = None
    responded_at: datetime | None = None


class ThreadInteractionOut(BaseModel):
    interaction_id: Id
    interaction_type: str
    interaction_status: str
    reported_by_user_id: Id
    reported_at: datetime
    confirmed_by_user_id: Id | None = None
    confirmed_at: datetime | None = None
    dispute_status: str
    trial_scheduled_at: datetime | None = None
    trial_schedule_proposed_by_user_id: Id | None = None
    trial_schedule_confirmed_by_user_id: Id | None = None
    trial_schedule_confirmed_at: datetime | None = None
    trial_outcome: str | None = None
    trial_outcome_proposed: str | None = None
    trial_outcome_proposed_by_user_id: Id | None = None
    trial_outcome_confirmer_user_id: Id | None = None
    trial_outcome_confirmed_at: datetime | None = None


class ThreadReviewOut(BaseModel):
    review_id: Id
    interaction_id: Id
    rating: int
    review_text: str | None = None
    moderation_status: str
    created_at: datetime


class EnquiryThreadOut(BaseModel):
    enquiry: ThreadEnquiryOut
    subjects: list[ThreadSubjectOut]
    responses: list[ThreadResponseOut]
    cancellation_requests: list[ThreadCancellationOut]
    interactions: list[ThreadInteractionOut]
    reviews: list[ThreadReviewOut]
