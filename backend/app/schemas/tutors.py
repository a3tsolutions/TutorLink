"""Public tutor discovery: the search query and the response shapes.

Response models are allow-lists of PUBLIC fields. Email, phone, document references and any other private
column can never appear here, even if a database view or function starts returning it.
"""
from typing import Literal

from pydantic import BaseModel, Field, ValidationInfo, field_validator

from app.core.serialization import Id
from app.schemas.common import BigintId

PAGE_SIZE_DEFAULT = 20
PAGE_SIZE_MAX = 100
OFFSET_MAX = 100_000
MAX_DISTANCE_KM_LIMIT = 10.0
DEFAULT_DISTANCE_KM = 3.0

TeachingMode = Literal["home", "online", "tutor_home"]


class SearchQuery(BaseModel):
    """Query string of GET /v1/tutors/search. Mirrors search_tutors() plus paging."""

    mode: TeachingMode
    locality_id: BigintId | None = Field(default=None, validate_default=True)
    subject_id: BigintId | None = None
    board_id: BigintId | None = None
    grade_id: BigintId | None = None
    language_id: BigintId | None = None
    max_distance_km: float | None = None
    limit: int = PAGE_SIZE_DEFAULT
    offset: int = 0

    @field_validator("locality_id")
    @classmethod
    def _locality_required_for_home_modes(cls, value: int | None, info: ValidationInfo) -> int | None:
        mode = info.data.get("mode")
        if mode in ("home", "tutor_home") and value is None:
            raise ValueError("Choose a locality for this kind of tutoring.")
        return value

    @field_validator("max_distance_km")
    @classmethod
    def _distance_range_for_tutor_home(cls, value: float | None, info: ValidationInfo) -> float | None:
        # Only tutor_home uses the distance; for the other modes the database ignores it.
        if info.data.get("mode") == "tutor_home" and value is not None and not 0 <= value <= MAX_DISTANCE_KM_LIMIT:
            raise ValueError("Distance must be between 0 and 10 km.")
        return value

    @field_validator("limit")
    @classmethod
    def _clamp_limit(cls, value: int) -> int:
        return min(max(value, 1), PAGE_SIZE_MAX)

    @field_validator("offset")
    @classmethod
    def _clamp_offset(cls, value: int) -> int:
        return min(max(value, 0), OFFSET_MAX)


class PublicLocationOut(BaseModel):
    """One place a tutor teaches in: Service Area, then the optional Locality and Specific Area / Landmark.

    The Specific Area is public by product decision (2026-12-05); migration 011 is where it is read.
    """

    service_area: str
    locality_id: Id | None = None
    locality_name: str | None = None
    specific_area: str | None = None


class TutorSearchRowOut(BaseModel):
    tutor_id: Id
    full_name: str
    bio: str | None = None
    qualifications_summary: str
    experience_years: float
    photo_url: str | None = None
    offers_home_tuition: bool
    offers_online_tuition: bool
    time_zone: str
    review_count: int
    avg_rating: float | None = None
    offers_tutor_home_tuition: bool
    home_locality_id: Id | None = None
    home_locality_name: str | None = None
    distance_km: float | None = None
    identity_status: str | None = None
    qualification_status: str | None = None
    tutor_home_area: PublicLocationOut | None = None
    student_home_areas: list[PublicLocationOut] = Field(default_factory=list)


class OfferingRowOut(BaseModel):
    board_id: Id
    board_name: str
    from_class: str
    to_class: str
    subjects: list[str]


class PublicFeeOptionOut(BaseModel):
    fee_option_id: Id
    tutor_id: Id
    subject_id: Id
    subject_name: str
    teaching_mode: str
    amount_inr: float
    fee_unit: str


class PublicServiceAreaOut(BaseModel):
    locality_id: Id | None = None  # a Service Area chosen without a Locality; locality_name then repeats the area
    locality_name: str
    city: str


class PublicSlotOut(BaseModel):
    day_of_week: int
    start_time: str
    end_time: str


class PublicReviewOut(BaseModel):
    review_id: Id
    rating: int
    review_text: str | None = None
    created_at: str


class PublicTutorProfileOut(BaseModel):
    """The search row without `distance_km`, plus the page sections."""

    tutor_id: Id
    full_name: str
    bio: str | None = None
    qualifications_summary: str
    experience_years: float
    photo_url: str | None = None
    offers_home_tuition: bool
    offers_online_tuition: bool
    time_zone: str
    review_count: int
    avg_rating: float | None = None
    offers_tutor_home_tuition: bool
    home_locality_id: Id | None = None
    home_locality_name: str | None = None
    identity_status: str | None = None
    qualification_status: str | None = None
    tutor_home_area: PublicLocationOut | None = None
    student_home_areas: list[PublicLocationOut] = Field(default_factory=list)
    languages: list[str]
    offerings: list[OfferingRowOut]
    fee_options: list[PublicFeeOptionOut]
    service_areas: list[PublicServiceAreaOut]
    availability: list[PublicSlotOut]
    recent_reviews: list[PublicReviewOut]
