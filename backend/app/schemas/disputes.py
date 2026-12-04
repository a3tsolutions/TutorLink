"""Validated request and response shapes for private dispute cases."""
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.serialization import Id
from app.schemas.common import BigintId

DisputeStatus = Literal["Open", "Awaiting other party", "Under admin review", "Resolved", "Closed", "Withdrawn"]
DisputeOutcome = Literal[
    "resolved_no_violation", "resolved_warning_issued", "resolved_account_action_taken",
    "closed_insufficient_information", "withdrawn",
]
DisputeReason = Literal["safety", "harassment", "lesson_concern", "miscommunication", "scheduling", "other"]


def _clean_text(value: str, limit: int) -> str:
    value = value.strip()
    if not value:
        raise ValueError("This field is required.")
    if len(value) > limit:
        raise ValueError(f"Use at most {limit} characters.")
    return value


class EvidenceReference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: str = Field(min_length=1, max_length=2048)
    label: str = Field(min_length=1, max_length=200)

    @field_validator("reference", "label")
    @classmethod
    def trim(cls, value: str) -> str:
        return _clean_text(value, 2048)


class DisputeCreateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    interaction_id: BigintId | None = None
    reason: DisputeReason
    description: str
    incident_at: datetime
    is_urgent_safety: bool = False
    evidence: list[EvidenceReference] = Field(default_factory=list, max_length=10)

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str) -> str:
        return _clean_text(value, 5000)

    @field_validator("incident_at")
    @classmethod
    def aware_incident(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Choose a date and time with a time zone.")
        return value.astimezone(timezone.utc)


class DisputeResponseInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    response_text: str
    evidence: list[EvidenceReference] = Field(default_factory=list, max_length=10)

    @field_validator("response_text")
    @classmethod
    def clean_response(cls, value: str) -> str:
        return _clean_text(value, 5000)


class DisputeAppealInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        return _clean_text(value, 5000)


class DisputeDecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    outcome: DisputeOutcome
    reason: str

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        return _clean_text(value, 5000)


class AdminDisputeCreateInput(DisputeCreateInput):
    reporter_user_id: BigintId


class DisputeEvidenceOut(BaseModel):
    dispute_evidence_id: Id
    added_by_user_id: Id
    label: str
    reference: str
    created_at: datetime


class DisputeResponseOut(BaseModel):
    responder_user_id: Id
    responder_name: str
    response_text: str
    created_at: datetime


class DisputeDecisionOut(BaseModel):
    dispute_decision_id: Id
    appeal_id: Id | None
    reviewer_user_id: Id
    reviewer_name: str
    outcome: DisputeOutcome
    reason: str
    decided_at: datetime


class DisputeAppealOut(BaseModel):
    dispute_appeal_id: Id
    appellant_user_id: Id
    appellant_name: str
    reason: str
    created_at: datetime


class DisputeOut(BaseModel):
    dispute_id: Id
    enquiry_id: Id
    interaction_id: Id | None
    parent_user_id: Id
    parent_name: str
    tutor_user_id: Id
    tutor_name: str
    reporter_user_id: Id
    reporter_name: str
    reason: DisputeReason
    description: str
    incident_at: datetime
    is_urgent_safety: bool
    status: DisputeStatus
    response_deadline: datetime
    created_at: datetime
    updated_at: datetime
    withdrawn_at: datetime | None
    responses: list[DisputeResponseOut] = Field(default_factory=list)
    evidence: list[DisputeEvidenceOut] = Field(default_factory=list)
    appeal: DisputeAppealOut | None = None
    decisions: list[DisputeDecisionOut] = Field(default_factory=list)


class DisputePageQuery(BaseModel):
    status: DisputeStatus | None = None
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=100000)
