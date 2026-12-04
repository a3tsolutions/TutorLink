"""Cancellation requests, lessons (tuition_interactions) and reviews. Field names are the database column names.

Parties, reporters and reviewers are never accepted from the browser: they come from the session.
"""
from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator

from app.core.serialization import Id

InteractionType = Literal["TRIAL_LESSON", "ONGOING_TUITION"]

TRIAL_STATUSES = ("Not Scheduled", "Scheduled", "Completed", "Cancelled", "Not Held")
ONGOING_STATUSES = ("Not Started", "Active", "Completed", "Stopped")
InteractionStatus = Literal[
    "Not Scheduled", "Scheduled", "Completed", "Cancelled", "Not Held", "Not Started", "Active", "Stopped"
]

REASON_MAX_LENGTH = 500
REVIEW_MAX_LENGTH = 500


def statuses_for(interaction_type: str) -> tuple[str, ...]:
    """The statuses the database CHECK (chk_interaction_type_status) allows for a lesson type."""
    return TRIAL_STATUSES if interaction_type == "TRIAL_LESSON" else ONGOING_STATUSES


def status_problem(interaction_type: str, status: str) -> str | None:
    if status in statuses_for(interaction_type):
        return None
    label = "a trial lesson" if interaction_type == "TRIAL_LESSON" else "ongoing tuition"
    return f"Choose one of: {', '.join(statuses_for(interaction_type))} (for {label})."


def _clean(value: str | None, limit: int) -> str | None:
    if value is None:
        return None
    text = value.strip()
    if not text:
        return None
    if len(text) > limit:
        raise ValueError(f"Use at most {limit} characters.")
    return text


class CancellationRequestInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str | None = None

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str | None) -> str | None:
        return _clean(value, REASON_MAX_LENGTH)


class CancellationDecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["Confirmed", "Rejected"]


class ReportInteractionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    interaction_type: InteractionType
    interaction_status: InteractionStatus

    @field_validator("interaction_status")
    @classmethod
    def _status_matches_type(cls, value: str, info: ValidationInfo) -> str:
        interaction_type = info.data.get("interaction_type")
        if interaction_type is not None:
            problem = status_problem(interaction_type, value)
            if problem:
                raise ValueError(problem)
        return value


class UpdateInteractionStatusInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    interaction_status: InteractionStatus


TrialOutcome = Literal["Completed", "Cancelled", "Not Held"]


class TrialScheduleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scheduled_at: datetime

    @field_validator("scheduled_at")
    @classmethod
    def _aware_datetime(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Choose a date and time with a time zone.")
        if value <= datetime.now(timezone.utc):
            raise ValueError("Choose a future date and time.")
        return value


class TrialOutcomeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    outcome: TrialOutcome


class ReviewInput(BaseModel):
    """parent_profile_id and tutor_id are never accepted: the backend reads them from the enquiry."""

    model_config = ConfigDict(extra="forbid")

    rating: Annotated[int, Field(strict=True, ge=1, le=5)]
    review_text: str | None = None

    @field_validator("review_text")
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return _clean(value, REVIEW_MAX_LENGTH)


class InteractionCreatedOut(BaseModel):
    interaction_id: Id


class ReviewCreatedOut(BaseModel):
    review_id: Id
