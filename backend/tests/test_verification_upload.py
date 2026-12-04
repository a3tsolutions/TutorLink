"""A tutor uploads a verification document: it is checked, stored privately, and recorded as the pending document.

Through the real FastAPI app with a fake repository and an in-memory bucket. MOCKED: no database and no Supabase, so the
real SQL and the real storage service are NOT exercised here (the storage client has its own tests with a mock
transport; the SQL is the same guarded insert the typed-reference route already uses)."""
import asyncio
from io import BytesIO
import re
from contextlib import asynccontextmanager
from typing import Any

import pytest
from PIL import Image
from pypdf import PdfWriter
from fastapi.testclient import TestClient
from starlette import formparsers
from starlette.requests import Request

from app.api.v1.tutor import _MULTIPART_OVERHEAD, upload_verification
from app.core.config import Settings
from app.core.errors import AppError
from app.main import create_app
from app.core.storage import StorageError, StorageNotConfiguredError
from app.repositories import tutor_listing
from tests.support import HEADERS, FakeConn, FakeDbError, FakeStorage, Who, build_client, make_user

URL = "/v1/me/tutor/verifications/upload"
def _pdf() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=72, height=72)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _image(fmt: str) -> bytes:
    output = BytesIO()
    Image.new("RGB", (2, 2), "white").save(output, format=fmt)
    return output.getvalue()


PDF = _pdf()
PNG = _image("PNG")
JPG = _image("JPEG")
KEY = re.compile(r"verifications/900/identity/[0-9a-f]{32}\.(pdf|png|jpg)")
LIMIT = 3_000_000


class Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.fail: dict[str, Exception] = {}
        self.added = True
        self.latest: list[str | None] = [None]  # answers of latest_verification_status, in order (the last one repeats)

    def names(self) -> list[str]:
        return [c for c, _ in self.calls]

    def seen(self, name: str) -> dict[str, Any]:
        return next(kw for call, kw in self.calls if call == name)


@pytest.fixture
def rec(monkeypatch) -> Recorder:
    r = Recorder()

    async def insert(conn, **kw):
        if "insert" in r.fail:
            raise r.fail["insert"]
        r.calls.append(("insert", kw))
        return r.added

    async def latest(conn, tutor_id, verification_type):
        r.calls.append(("latest", {"tutor_id": tutor_id, "verification_type": verification_type}))
        return r.latest.pop(0) if len(r.latest) > 1 else r.latest[0]

    monkeypatch.setattr(tutor_listing, "insert_verification_if_allowed", insert)
    monkeypatch.setattr(tutor_listing, "latest_verification_status", latest)
    return r


@pytest.fixture
def who() -> Who:
    return Who(make_user("tutor", tutor_id=900))


@pytest.fixture
def conn() -> FakeConn:
    return FakeConn()


@pytest.fixture
def storage() -> FakeStorage:
    return FakeStorage()


@pytest.fixture
def client(rec, who, conn, storage):
    yield from build_client(who, conn, storage)


def upload(client: TestClient, data: bytes = PDF, *, vtype: str = "identity", name: str = "id.pdf",
           ctype: str = "application/pdf", headers: dict | None = None):
    return client.post(
        URL, headers=HEADERS if headers is None else headers,
        data={"verification_type": vtype}, files={"file": (name, data, ctype)},
    )


def track_temp_files(monkeypatch) -> list[Any]:
    created: list[Any] = []
    original = formparsers.SpooledTemporaryFile

    def tracked(*args: Any, **kwargs: Any) -> Any:
        file = original(*args, **kwargs)
        created.append(file)
        return file

    monkeypatch.setattr(formparsers, "SpooledTemporaryFile", tracked)
    return created


# ---------- access ----------

def test_only_active_tutors_may_upload(client: TestClient, who: Who, rec: Recorder, storage: FakeStorage) -> None:
    who.user = None
    assert upload(client).status_code == 401
    for role in ("parent", "admin"):
        who.user = make_user(role)
        assert upload(client).status_code == 403
    who.user = make_user("tutor", tutor_id=900, account_status="suspended")
    assert upload(client).status_code == 403
    assert rec.calls == [] and storage.calls == []


def test_foreign_origin_is_refused(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    assert upload(client, headers={"Origin": "https://evil.example"}).status_code == 403
    assert rec.calls == [] and storage.calls == []


def test_tutor_without_a_profile_row_gets_404(client: TestClient, who: Who, rec: Recorder, storage: FakeStorage) -> None:
    who.user = make_user("tutor", tutor_id=None)
    assert upload(client).status_code == 404
    assert rec.calls == [] and storage.calls == []


# ---------- the happy path ----------

@pytest.mark.parametrize("data,content_type,extension", [(PDF, "application/pdf", "pdf"), (PNG, "image/png", "png"), (JPG, "image/jpeg", "jpg")])
def test_upload_stores_privately_and_records_the_key(
    client: TestClient, rec: Recorder, storage: FakeStorage, conn: FakeConn, data: bytes, content_type: str, extension: str
) -> None:
    res = upload(client, data, name=f"scan.{extension}", ctype=content_type)
    assert res.status_code == 204 and res.content == b""
    assert len(storage.objects) == 1
    (key, (stored, stored_type)), = storage.objects.items()
    assert KEY.fullmatch(key) and key.endswith(f".{extension}")
    assert stored == data and stored_type == content_type
    call = rec.seen("insert")
    assert call["tutor_id"] == 900 and call["verification_type"] == "identity" and call["document_reference"] == key
    assert conn.transactions == 1
    assert res.headers["cache-control"] == "no-store"


def test_a_qualification_document_is_filed_under_its_own_type(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    assert upload(client, vtype="qualification").status_code == 204
    (key,) = storage.objects
    assert key.startswith("verifications/900/qualification/")
    assert rec.seen("insert")["verification_type"] == "qualification"


def test_each_upload_gets_its_own_random_name(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    rec.latest = ["rejected"]
    upload(client)
    upload(client)
    assert len(storage.objects) == 2  # a re-upload after a rejection never overwrites the earlier file


def test_a_rejected_document_may_be_replaced(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    rec.latest = ["rejected"]
    assert upload(client).status_code == 204 and len(storage.objects) == 1


# ---------- what is accepted is decided from the file itself ----------

def test_the_type_comes_from_the_bytes_not_from_the_name_or_header(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    assert upload(client, PNG, name="id.pdf", ctype="application/pdf").status_code == 204
    (key, (_, stored_type)), = storage.objects.items()
    assert key.endswith(".png") and stored_type == "image/png"


@pytest.mark.parametrize("data", [
    b"hello world", b"<html><script>alert(1)</script></html>", b"MZ\x90\x00" + b"x" * 100, b"GIF89a" + b"x" * 100,
    b"  %PDF-1.4" + b"x" * 100, b"PK\x03\x04" + b"x" * 100,
])
def test_other_files_are_refused_even_if_named_like_a_pdf(client: TestClient, rec: Recorder, storage: FakeStorage, data: bytes) -> None:
    res = upload(client, data, name="id.pdf", ctype="application/pdf")
    assert res.status_code == 422 and res.json()["error"]["fields"] == {"file": "Upload a PDF, JPG or PNG file."}
    assert storage.calls == [] and "insert" not in rec.names()


def test_an_empty_file_is_refused(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    res = upload(client, b"")
    assert res.status_code == 422 and "empty" in res.json()["error"]["fields"]["file"]
    assert storage.calls == [] and "insert" not in rec.names()


def test_a_file_of_exactly_the_limit_is_accepted_and_one_byte_more_is_not(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    exact = PDF + b"0" * (LIMIT - len(PDF))
    assert len(exact) == LIMIT and upload(client, exact).status_code == 204
    storage.objects.clear()
    storage.calls.clear()
    res = upload(client, exact + b"0")
    assert res.status_code == 422 and "too large" in res.json()["error"]["fields"]["file"] and "3 MB" in res.json()["error"]["message"]
    assert storage.calls == []


def test_content_length_over_request_limit_is_refused_before_multipart_parsing(
    client: TestClient, rec: Recorder, storage: FakeStorage, monkeypatch
) -> None:
    def must_not_parse(self, **kwargs):
        raise AssertionError("oversized Content-Length must be rejected before multipart parsing")

    monkeypatch.setattr(Request, "form", must_not_parse)
    res = upload(client, PDF + b"0" * (LIMIT + _MULTIPART_OVERHEAD))
    assert res.status_code == 422 and "too large" in res.json()["error"]["message"]
    assert storage.calls == [] and rec.calls == []


@pytest.mark.anyio
async def test_streamed_oversized_body_without_content_length_is_rejected_and_closes_tempfile(monkeypatch) -> None:
    boundary = "tutorlink-boundary"
    prefix = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"verification_type\"\r\n\r\nidentity\r\n"
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"id.pdf\"\r\n"
        "Content-Type: application/pdf\r\n\r\n"
    ).encode()
    chunks = iter((prefix + PDF, b"x" * (LIMIT + _MULTIPART_OVERHEAD)))
    created = track_temp_files(monkeypatch)

    async def receive() -> dict[str, Any]:
        try:
            chunk = next(chunks)
        except StopIteration:
            return {"type": "http.request", "body": b"", "more_body": False}
        return {"type": "http.request", "body": chunk, "more_body": True}

    app = create_app(
        Settings(database_url="postgresql://unused", session_secret="s" * 40), connect_database=False
    )
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": URL,
        "raw_path": URL.encode(),
        "query_string": b"",
        "headers": [(b"content-type", f"multipart/form-data; boundary={boundary}".encode())],
        "client": ("127.0.0.1", 1234),
        "server": ("testserver", 80),
        "app": app,
    }
    request = Request(scope, receive)
    assert "content-length" not in request.headers

    with pytest.raises(AppError) as caught:
        await upload_verification(request, make_user("tutor", tutor_id=900), FakeConn(), FakeStorage())

    assert caught.value.status_code == 422
    assert "too large" in caught.value.message
    assert created and all(file.closed for file in created)


def test_multipart_parser_rejects_multiple_file_parts_and_closes_temporary_files(
    client: TestClient, rec: Recorder, storage: FakeStorage, monkeypatch
) -> None:
    created = track_temp_files(monkeypatch)
    res = client.post(
        URL,
        headers=HEADERS,
        data={"verification_type": "identity"},
        files=[("file", ("first.pdf", PDF, "application/pdf")), ("file", ("second.pdf", PDF, "application/pdf"))],
    )
    assert res.status_code == 422 and "file" in res.json()["error"]["fields"]
    assert created and all(file.closed for file in created)
    assert storage.calls == [] and rec.calls == []


def test_successful_upload_closes_the_multipart_temporary_file(
    client: TestClient, monkeypatch
) -> None:
    created = track_temp_files(monkeypatch)
    assert upload(client).status_code == 204
    assert created and all(file.closed for file in created)


@pytest.mark.parametrize("kwargs", [
    {"vtype": "passport"}, {"vtype": ""}, {"vtype": "IDENTITY"},
])
def test_unknown_document_types_are_refused(client: TestClient, rec: Recorder, storage: FakeStorage, kwargs: dict) -> None:
    res = upload(client, **kwargs)
    assert res.status_code == 422 and "verification_type" in res.json()["error"]["fields"]
    assert storage.calls == [] and rec.calls == []


def test_a_request_without_a_file_is_refused(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    res = client.post(URL, headers=HEADERS, data={"verification_type": "identity"})
    assert res.status_code == 422 and res.json()["error"]["fields"] == {"file": "Choose a file to upload."}
    res = client.post(URL, headers=HEADERS, data={"verification_type": "identity", "file": "not a file part"})
    assert res.status_code == 422 and "file" in res.json()["error"]["fields"]
    assert storage.calls == [] and rec.calls == []


def test_a_json_body_is_not_an_upload(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    res = client.post(URL, headers=HEADERS, json={"verification_type": "identity", "file": "x"})
    assert res.status_code == 422 and storage.calls == [] and rec.calls == []


def test_untrusted_ids_status_and_document_reference_fields_are_rejected(
    client: TestClient, rec: Recorder, storage: FakeStorage
) -> None:
    res = client.post(URL, headers=HEADERS, data={"verification_type": "identity", "tutor_id": "5", "status": "approved",
                                                   "document_reference": "verifications/5/identity/" + "a" * 32 + ".pdf"},
                      files={"file": ("id.pdf", PDF, "application/pdf")})
    assert res.status_code == 422 and res.json()["error"]["code"] == "validation"
    assert rec.calls == [] and storage.calls == []


# ---------- one pending or approved document at a time ----------

@pytest.mark.parametrize("latest,text", [("pending", "waiting for review"), ("approved", "already approved")])
def test_nothing_is_stored_while_a_document_is_pending_or_approved(
    client: TestClient, rec: Recorder, storage: FakeStorage, latest: str, text: str
) -> None:
    rec.latest = [latest]
    res = upload(client)
    assert res.status_code == 409 and text in res.json()["error"]["message"]
    assert storage.calls == [] and "insert" not in rec.names()


def test_losing_a_race_removes_the_stored_file(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    rec.latest = [None, "pending"]  # clear when checked, taken by someone else before the insert
    rec.added = False
    res = upload(client)
    assert res.status_code == 409 and "waiting for review" in res.json()["error"]["message"]
    assert [c for c, _ in storage.calls] == ["put", "delete"] and storage.objects == {}


def test_a_failed_cleanup_does_not_hide_the_real_answer(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    rec.latest = [None, "approved"]
    rec.added = False
    storage.fail["delete"] = StorageError("storage down")
    res = upload(client)
    assert res.status_code == 409 and "already approved" in res.json()["error"]["message"]


def test_slow_cleanup_is_bounded_and_does_not_hide_the_real_answer(
    client: TestClient, rec: Recorder, storage: FakeStorage, monkeypatch
) -> None:
    from app.services import tutor_listing_service

    rec.latest = [None, "approved"]
    rec.added = False

    async def slow_delete(key: str) -> None:
        await asyncio.sleep(1)

    storage.delete = slow_delete
    monkeypatch.setattr(tutor_listing_service, "_CLEANUP_TIMEOUT_SECONDS", 0.001)
    response = upload(client)
    assert response.status_code == 409 and "already approved" in response.json()["error"]["message"]


def test_timed_out_upload_attempts_cleanup_if_provider_may_have_stored_the_object(
    client: TestClient, rec: Recorder, storage: FakeStorage
) -> None:
    async def accepted_then_timed_out(key: str, data: bytes, content_type: str) -> None:
        storage.calls.append(("put", key))
        storage.objects[key] = (data, content_type)
        raise StorageError("provider timed out after accepting request")

    storage.put = accepted_then_timed_out
    response = upload(client)
    assert response.status_code == 502
    assert [operation for operation, _ in storage.calls] == ["put", "delete"]
    assert storage.objects == {} and "insert" not in rec.names()


@pytest.mark.anyio
async def test_cancellation_after_upload_rolls_back_and_cleans_up(
    rec: Recorder, conn: FakeConn, storage: FakeStorage, monkeypatch
) -> None:
    from app.repositories import tutor_listing
    from app.services.tutor_listing_service import upload_verification_document

    async def cancel(conn, **kwargs):
        raise asyncio.CancelledError()

    monkeypatch.setattr(tutor_listing, "insert_verification_if_allowed", cancel)
    with pytest.raises(asyncio.CancelledError):
        await upload_verification_document(
            conn, storage, make_user("tutor", tutor_id=900), verification_type="identity", data=PDF, max_bytes=LIMIT
        )
    assert conn.rolled_back == 1
    assert [operation for operation, _ in storage.calls] == ["put", "delete"] and storage.objects == {}


@pytest.mark.anyio
async def test_cancellation_during_transaction_commit_retains_potentially_referenced_object(
    rec: Recorder, storage: FakeStorage, monkeypatch
) -> None:
    from app.services.tutor_listing_service import upload_verification_document

    class CancelOnCommit:
        @asynccontextmanager
        async def transaction(self):
            yield
            raise asyncio.CancelledError()


    with pytest.raises(asyncio.CancelledError):
        await upload_verification_document(
            CancelOnCommit(), storage, make_user("tutor", tutor_id=900), verification_type="identity", data=PDF,
            max_bytes=LIMIT,
        )
    assert [operation for operation, _ in storage.calls] == ["put"]
    assert len(storage.objects) == 1


# ---------- failures ----------

def test_a_database_failure_removes_the_stored_file(client: TestClient, rec: Recorder, storage: FakeStorage, conn: FakeConn) -> None:
    rec.fail["insert"] = FakeDbError("XX000", "relation secret_table")
    res = upload(client)
    assert res.status_code == 500 and "secret_table" not in res.text
    assert storage.objects == {} and [c for c, _ in storage.calls] == ["put", "delete"] and conn.rolled_back == 1


def test_a_storage_failure_stores_nothing_and_records_nothing(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    storage.fail["put"] = StorageError("upload refused: HTTP 415 'mime type application/pdf is not supported' sb_secret_abc")
    res = upload(client)
    assert res.status_code == 502 and res.json()["error"]["code"] == "storage_unavailable"
    assert "415" not in res.text and "sb_secret" not in res.text and "mime" not in res.text
    assert "insert" not in rec.names()


def test_uploads_are_switched_off_when_storage_is_not_configured(client: TestClient, rec: Recorder, storage: FakeStorage) -> None:
    storage.fail["put"] = StorageNotConfiguredError("SUPABASE_URL is not set")
    res = upload(client)
    assert res.status_code == 503 and "SUPABASE" not in res.text
    assert "insert" not in rec.names()


# ---------- the typed-reference route cannot impersonate a stored file ----------

@pytest.mark.parametrize("reference", [
    "verifications/5/identity/" + "a" * 32 + ".pdf",
    "  verifications/900/qualification/" + "0" * 32 + ".png  ",
])
def test_a_typed_reference_cannot_look_like_a_stored_file(client: TestClient, rec: Recorder, reference: str) -> None:
    res = client.post("/v1/me/tutor/verifications", headers=HEADERS, json={"verification_type": "identity", "document_reference": reference})
    assert res.status_code == 422 and "reserved for uploaded files" in res.text
    assert rec.calls == []


def test_an_ordinary_typed_reference_still_works(client: TestClient, rec: Recorder) -> None:
    res = client.post("/v1/me/tutor/verifications", headers=HEADERS,
                      json={"verification_type": "identity", "document_reference": "verifications are on my drive"})
    assert res.status_code == 204
