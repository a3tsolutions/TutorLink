"""Response shapes for /v1/reference-data. Field names are the keys get_reference_data() returns.

Every response model is an allow-list: a key the database adds later is dropped, not leaked, until it is added here.
The database sends ids as JSON numbers; `Id` turns them into strings for the frontend.
"""
from pydantic import BaseModel

from app.core.serialization import Id


class BoardOut(BaseModel):
    board_id: Id
    board_name: str


class GradeOut(BaseModel):
    grade_id: Id
    grade_name: str
    education_level: str
    sort_order: float


class SubjectRefOut(BaseModel):
    subject_id: Id
    subject_name: str
    levels: list[str]


class LanguageOut(BaseModel):
    language_id: Id
    language_name: str


class LocalityOut(BaseModel):
    locality_id: Id
    locality_name: str
    city: str
    is_listed: bool = False  # only listed localities are offered in the tutor's Service Area fields


class ReferenceDataOut(BaseModel):
    boards: list[BoardOut]
    grades: list[GradeOut]
    subjects: list[SubjectRefOut]
    languages: list[LanguageOut]
    localities: list[LocalityOut]
    service_areas: list[str] = []


class LevelSubjectOut(BaseModel):
    subject_id: Id
    subject_name: str
