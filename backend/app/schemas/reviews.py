"""The signed-in parent's own reviews. Field names are the database column names; ids leave the API as strings."""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, field_validator

from app.core.serialization import Id
from app.schemas.tutors import OFFSET_MAX, PAGE_SIZE_MAX


class MyReviewsQuery(BaseModel):
    """The dashboard asks for the whole list in one request, so the default page is the largest one allowed."""

    limit: int = PAGE_SIZE_MAX
    offset: int = 0

    @field_validator("limit")
    @classmethod
    def _clamp_limit(cls, value: int) -> int:
        return min(max(value, 1), PAGE_SIZE_MAX)

    @field_validator("offset")
    @classmethod
    def _clamp_offset(cls, value: int) -> int:
        return min(max(value, 0), OFFSET_MAX)


class MyReviewRowOut(BaseModel):
    """A review the parent wrote. Hidden ones are included (it is the parent's own); no parent ids or contact data."""

    review_id: Id
    tutor_id: Id
    tutor_name: str
    rating: int
    review_text: str | None
    moderation_status: Literal["visible", "hidden"]
    created_at: datetime
