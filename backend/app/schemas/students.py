"""Students and the parent's contact preference. Field names are the database column names."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.serialization import Id
from app.schemas.common import BigintId

MAX_REQUIRED_SUBJECTS = 30


class StudentInput(BaseModel):
    """Body of POST and PUT /v1/me/students. parent_profile_id is never accepted: it comes from the session."""

    model_config = ConfigDict(extra="forbid")

    student_name: str | None = None
    board_id: BigintId
    grade_id: BigintId
    required_subject_ids: list[BigintId] = Field(default_factory=list, max_length=MAX_REQUIRED_SUBJECTS)

    @field_validator("student_name")
    @classmethod
    def _student_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        name = " ".join(value.split())
        if not name:
            return None
        if len(name) > 150:
            raise ValueError("Use at most 150 characters.")
        return name

    @field_validator("required_subject_ids")
    @classmethod
    def _unique_subjects(cls, value: list[int]) -> list[int]:
        return list(dict.fromkeys(value))  # keep order, drop repeats (the table's key is student + subject)


class StudentRowOut(BaseModel):
    student_id: Id
    student_name: str | None = None
    board_id: Id
    board_name: str
    grade_id: Id
    grade_name: str
    education_level: str
    required_subject_ids: list[Id]
    required_subjects: list[str]


class StudentCreatedOut(BaseModel):
    student_id: Id


class ContactMethodInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preferred_contact_method: Literal["email", "phone"] | None
