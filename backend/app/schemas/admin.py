"""Admin requests and responses. Field names are the database column names; ids leave the API as strings.

admin_user_id / reviewed_by_admin_id are never accepted from the browser: they come from the session.
document_reference is private and appears ONLY in these admin responses.
"""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator

from app.core.serialization import Id
from app.schemas.auth import AccountStatus, Role
from app.schemas.tutors import OFFSET_MAX, PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX

ProfileStatus = Literal["draft", "pending_review", "published", "rejected", "changes_requested"]
VerificationStatus = Literal["pending", "approved", "rejected"]
VerificationType = Literal["identity", "qualification"]
ModerationDecision = Literal["approved", "rejected", "changes_requested"]
ReviewVisibility = Literal["visible", "hidden"]
ReviewDecision = Literal["hide", "restore"]
DisputeStatus = Literal["None", "Disputed", "Resolved"]
EnquiryStatus = Literal["Pending", "Accepted", "Declined", "Cancelled", "Closed"]
InteractionType = Literal["TRIAL_LESSON", "ONGOING_TUITION"]

REASON_MAX = 1000


class _Page(BaseModel):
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


class AdminPageQuery(_Page):
    pass


class AdminQueueQuery(_Page):
    status: ProfileStatus = "pending_review"


class AdminReviewQuery(_Page):
    moderation_status: ReviewVisibility | None = None


class AdminAccountQuery(_Page):
    role: Role | None = None
    account_status: AccountStatus | None = None


class AdminEnquiryQuery(_Page):
    status: EnquiryStatus | None = None


class AdminDisputeQuery(_Page):
    # Only lessons that have a dispute state other than 'None'. The default is the open ones.
    dispute_status: Literal["Disputed", "Resolved"] = "Disputed"


class AccountStatusInput(BaseModel):
    """The only account change an admin can make here. The role, name and credentials are never accepted."""

    model_config = ConfigDict(extra="forbid")
    account_status: AccountStatus


class VerificationDecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["approved", "rejected"]  # 'pending' is not a decision


class _ReasonInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str | None = None

    @field_validator("reason")
    @classmethod
    def _trim(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if len(value) > REASON_MAX:
            raise ValueError(f"The reason is too long (at most {REASON_MAX} characters).")
        return value or None


class ProfileModerationInput(_ReasonInput):
    decision: ModerationDecision


class ReviewModerationInput(_ReasonInput):
    decision: ReviewDecision


class AdminQueueRowOut(BaseModel):
    tutor_id: Id
    full_name: str
    profile_status: ProfileStatus
    submitted_for_review_at: datetime | None
    identity_status: VerificationStatus | None
    identity_document_reference: str | None
    qualification_status: VerificationStatus | None
    qualification_document_reference: str | None
    latest_decision: ModerationDecision | None
    latest_decision_at: datetime | None


class AdminPendingVerificationOut(BaseModel):
    verification_id: Id
    tutor_id: Id
    tutor_name: str
    verification_type: VerificationType
    document_reference: str | None


class AdminTutorTrialPairOut(BaseModel):
    tutor_id: Id
    tutor_name: str
    distinct_parent_tutor_pairs: int


class AdminAccountRowOut(BaseModel):
    """No email, phone or password data: contact details are never returned to another user, admins included."""

    user_id: Id
    full_name: str
    role: Role
    account_status: AccountStatus
    created_at: datetime


class AdminEnquiryRowOut(BaseModel):
    """Overview only: no message text, no student name and no contact details."""

    enquiry_id: Id
    status: EnquiryStatus
    created_at: datetime
    updated_at: datetime
    tutor_id: Id
    tutor_name: str
    parent_name: str
    subjects: list[str]
    pending_cancellation: bool


class AdminDisputeRowOut(BaseModel):
    """A lesson with a dispute state. The schema does not record who raised the dispute, so none is shown."""

    interaction_id: Id
    enquiry_id: Id
    interaction_type: InteractionType
    interaction_status: str
    dispute_status: Literal["Disputed", "Resolved"]
    tutor_id: Id
    tutor_name: str
    parent_name: str
    reported_at: datetime
    confirmed_at: datetime | None


class AdminReviewRowOut(BaseModel):
    review_id: Id
    tutor_id: Id
    tutor_name: str
    parent_name: str
    rating: int
    review_text: str | None
    moderation_status: ReviewVisibility
    created_at: datetime
    dispute_status: DisputeStatus
    last_decision: ReviewDecision | None
    last_reason: str | None
