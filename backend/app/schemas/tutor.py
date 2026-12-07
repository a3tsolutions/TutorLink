"""The signed-in tutor's own data. Field names are the database column names.

tutor_id and profile_status are never accepted from the browser: the id comes from the session and the status
changes only through the submit route (or, later, the admin routes).
"""
import re
from datetime import time
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from app.core.documents import looks_like_stored_key
from app.core.serialization import Id
from app.schemas.common import BigintId
from app.schemas.tutors import OfferingRowOut

ProfileStatus = Literal["draft", "pending_review", "published", "rejected", "changes_requested"]
Gender = Literal["Male", "Female", "Other"]

MAX_SUBJECTS_PER_CHANGE = 60
MAX_LANGUAGES = 30
MAX_SERVICE_AREAS = 50
SPECIFIC_AREA_MAX = 200


class LocationAreaInput(BaseModel):
    """One Service Area for an in-person mode. Locality and Specific Area / Landmark are optional."""

    model_config = ConfigDict(extra="forbid")

    service_area: str = Field(min_length=1, max_length=100)
    locality_id: BigintId | None = None
    specific_area: str | None = Field(default=None, max_length=SPECIFIC_AREA_MAX)

    @field_validator("specific_area")
    @classmethod
    def _blank_is_none(cls, value: str | None) -> str | None:
        return (value or "").strip() or None


class TutorProfilePatch(BaseModel):
    """Body of PATCH /v1/me/tutor/profile. Only the fields that are sent are changed; null clears bio.
    student_home_areas replaces the whole list. The first save creates the profile row."""

    model_config = ConfigDict(extra="forbid")

    bio: str | None = Field(default=None, max_length=2000)
    qualifications_summary: str | None = Field(default=None, max_length=1000)
    experience_years: Decimal | None = Field(default=None, ge=0, le=80, max_digits=4, decimal_places=1)
    gender: Gender | None = None
    offers_home_tuition: bool | None = None
    offers_online_tuition: bool | None = None
    offers_tutor_home_tuition: bool | None = None
    tutor_home_area: LocationAreaInput | None = None
    student_home_areas: list[LocationAreaInput] | None = Field(default=None, max_length=MAX_SERVICE_AREAS)

    @field_validator("bio", "qualifications_summary")
    @classmethod
    def _trim(cls, value: str | None) -> str | None:
        return None if value is None else value.strip()

    @model_validator(mode="after")
    def _not_null_columns(self) -> "TutorProfilePatch":
        # qualifications_summary, experience_years and the three mode flags are NOT NULL columns: sending null is wrong.
        for name in ("qualifications_summary", "experience_years", "offers_home_tuition", "gender",
                     "offers_online_tuition", "offers_tutor_home_tuition", "student_home_areas"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        names = [area.service_area for area in self.student_home_areas or []]
        if len(names) != len(set(names)):
            raise ValueError("Choose each Region only once.")
        if self.offers_home_tuition is False and self.student_home_areas:
            raise ValueError("Student-home areas need the At student's home mode.")
        if self.offers_tutor_home_tuition is False and self.tutor_home_area:
            raise ValueError("A tutor-home area needs the At tutor's home mode.")
        return self


class OfferingChangeInput(BaseModel):
    """Body of POST /v1/me/tutor/offerings and /offerings/remove."""

    model_config = ConfigDict(extra="forbid")

    board_id: BigintId
    from_grade_id: BigintId
    to_grade_id: BigintId
    subject_ids: list[BigintId] = Field(min_length=1, max_length=MAX_SUBJECTS_PER_CHANGE)

    @field_validator("subject_ids")
    @classmethod
    def _unique(cls, value: list[int]) -> list[int]:
        return list(dict.fromkeys(value))


class LanguagesInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    language_ids: list[BigintId] = Field(max_length=MAX_LANGUAGES)

    @field_validator("language_ids")
    @classmethod
    def _unique(cls, value: list[int]) -> list[int]:
        return list(dict.fromkeys(value))


TeachingMode = Literal["home", "online", "tutor_home"]
FeeUnit = Literal["hourly", "per_session", "monthly"]
VerificationType = Literal["identity", "qualification"]

DOCUMENT_REFERENCE_MAX = 500
_CLOCK = re.compile(r"^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$")


def parse_clock(value: str) -> time:
    """'16:00' or '16:00:00' (what the frontend sends) to a time. Numbers and other shapes are refused."""
    if not isinstance(value, str) or not _CLOCK.match(value.strip()):
        raise ValueError("Use a time like 16:00.")
    parts = [int(x) for x in value.strip().split(":")]
    return time(*parts)


class FeeOptionInput(BaseModel):
    """Body of POST /v1/me/tutor/fee-options. tutor_id comes from the session."""

    model_config = ConfigDict(extra="forbid")

    subject_id: BigintId
    teaching_mode: TeachingMode
    amount_inr: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    fee_unit: FeeUnit


class FeeOptionActiveInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    is_active: StrictBool


class SlotInput(BaseModel):
    """Body of POST /v1/me/tutor/availability. Times arrive as HH:MM or HH:MM:SS and are stored as time."""

    model_config = ConfigDict(extra="forbid")

    day_of_week: int = Field(ge=1, le=7)
    start_time: time
    end_time: time

    @field_validator("start_time", "end_time", mode="before")
    @classmethod
    def _clock(cls, value: object) -> time:
        return parse_clock(value)  # type: ignore[arg-type]

    @model_validator(mode="after")
    def _order(self) -> "SlotInput":
        if not self.end_time > self.start_time:
            raise ValueError("End time must be after start time.")
        return self


class SlotRetireInput(BaseModel):
    """Slots are retired, never deleted, and never switched back on: only is_active=false is accepted."""

    model_config = ConfigDict(extra="forbid")
    is_active: Literal[False]


class VerificationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    verification_type: VerificationType
    document_reference: str

    @field_validator("document_reference")
    @classmethod
    def _reference(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Add a document reference.")
        if len(value) > DOCUMENT_REFERENCE_MAX:
            raise ValueError(f"Use at most {DOCUMENT_REFERENCE_MAX} characters.")
        if looks_like_stored_key(value):
            # Names of files held in private storage are written only by the upload route. A typed reference must not
            # be able to point an admin at another tutor's file.
            raise ValueError("That reference is reserved for uploaded files. Upload the file instead.")
        return value


# ---------- responses (allow-lists) ----------

class ProfileStatusOut(BaseModel):
    profile_status: ProfileStatus


class RowsChangedOut(BaseModel):
    rows_changed: int


class LatestModerationOut(BaseModel):
    decision: str
    reason: str | None = None
    created_at: str


class VerificationStatusOut(BaseModel):
    verification_type: str
    status: str
    reviewed_at: str | None = None


class EnquiryCountsOut(BaseModel):
    pending: int
    accepted: int


class TutorDashboardOut(BaseModel):
    tutor_id: Id
    profile_status: ProfileStatus
    submitted_for_review_at: str | None = None
    missing_for_publication: list[str]
    latest_moderation: LatestModerationOut | None = None
    verifications: list[VerificationStatusOut]
    enquiry_counts: EnquiryCountsOut
    offering_rows: int
    active_fee_options: int


class EditableFeeOptionOut(BaseModel):
    fee_option_id: Id
    subject_id: Id
    subject_name: str
    teaching_mode: str
    amount_inr: float
    fee_unit: str
    is_active: bool


class EditableSlotOut(BaseModel):
    availability_id: Id
    day_of_week: int
    start_time: str
    end_time: str
    is_active: bool

    @field_validator("start_time", "end_time", mode="before")
    @classmethod
    def _clock_text(cls, value: object) -> object:
        return value.strftime("%H:%M:%S") if isinstance(value, time) else value


class LocationAreaOut(BaseModel):
    service_area: str
    locality_id: Id | None = None
    specific_area: str | None = None


class TutorProfileForEditOut(BaseModel):
    tutor_id: Id
    bio: str | None = None
    qualifications_summary: str
    experience_years: float
    gender: Gender | None = None
    photo_url: str | None = None
    offers_home_tuition: bool
    offers_online_tuition: bool
    offers_tutor_home_tuition: bool
    tutor_home_area: LocationAreaOut | None = None
    time_zone: str
    profile_status: ProfileStatus
    language_ids: list[Id]
    student_home_areas: list[LocationAreaOut]
    fee_options: list[EditableFeeOptionOut]
    availability: list[EditableSlotOut]
    offering_rows: list[OfferingRowOut]


class ProfilePhotoOut(BaseModel):
    photo_url: str | None
    cleanup_pending: bool = False