"""Verification document files: which files are accepted, how they are named in storage, and how a stored reference
is read back.

Two rules carry the security of the feature:

1. The file TYPE is decided from the file's own first bytes, never from the file name or the Content-Type header the
   browser sent. Only PDF, JPEG and PNG are accepted, and the type that is stored and later served is the sniffed one.
2. A stored file's name is `verifications/<tutor_id>/<type>/<random>.<ext>` and is saved in
   verification_records.document_reference. When an admin opens a record, the key is parsed again and must belong to
   that record's own tutor and type, so a reference typed by hand can never point at someone else's file.
"""
import re
import uuid
from io import BytesIO
from dataclasses import dataclass

from PIL import Image
from pypdf import PdfReader


@dataclass(frozen=True)
class FileKind:
    content_type: str
    extension: str


PDF = FileKind("application/pdf", "pdf")
JPEG = FileKind("image/jpeg", "jpg")
PNG = FileKind("image/png", "png")

_BY_EXTENSION = {kind.extension: kind for kind in (PDF, JPEG, PNG)}


def sniff_kind(data: bytes) -> FileKind | None:
    """PDF, JPEG or PNG judged by the file's signature. None for anything else (including an empty file)."""
    if data.startswith(b"%PDF-"):
        try:
            reader = PdfReader(BytesIO(data), strict=True)
            if reader.is_encrypted or not reader.pages:
                return None
        except Exception:
            return None
        return PDF
    if data.startswith(b"\xff\xd8\xff"):
        kind = JPEG
    elif data.startswith(b"\x89PNG\r\n\x1a\n"):
        kind = PNG
    else:
        return None
    try:
        with Image.open(BytesIO(data)) as image:
            if image.format not in ("JPEG", "PNG") or image.width * image.height > 40_000_000:
                return None
            image.verify()
    except Exception:
        return None
    return kind


_KEY = re.compile(
    r"verifications/(?P<tutor>[0-9]{1,18})/(?P<type>identity|qualification)/(?P<name>[0-9a-f]{32})\.(?P<ext>pdf|jpg|png)"
)


def new_key(tutor_id: int, verification_type: str, kind: FileKind) -> str:
    """A fresh, unguessable storage key. Random per upload, so a re-upload never overwrites an older file."""
    return f"verifications/{tutor_id}/{verification_type}/{uuid.uuid4().hex}.{kind.extension}"


@dataclass(frozen=True)
class StoredFile:
    key: str
    tutor_id: int
    verification_type: str
    kind: FileKind


def parse_key(reference: str | None) -> StoredFile | None:
    """The stored file a document_reference points at, or None when it is something else (for example a note typed
    by a tutor before uploads existed). The whole string must match: no surrounding text, no extra path parts."""
    if not reference:
        return None
    match = _KEY.fullmatch(reference)
    if match is None:
        return None
    return StoredFile(
        key=reference,
        tutor_id=int(match["tutor"]),
        verification_type=match["type"],
        kind=_BY_EXTENSION[match["ext"]],
    )


def looks_like_stored_key(reference: str) -> bool:
    return parse_key(reference) is not None
