"""Own-profile photo upload/removal, with fake database/storage boundaries."""
import io
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.api.deps import get_profile_photo_storage
from app.repositories import tutor_profiles
from tests.support import HEADERS, FakeConn, Who, build_client, make_user

TUTOR = make_user("tutor", user_id=91, tutor_id=900)


def png_bytes() -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (2, 2), "red").save(output, format="PNG")
    return output.getvalue()


class PhotoStorage:
    def __init__(self):
        self.objects = {}
        self.calls = []
        self.fail_delete = False

    async def put(self, key, data, content_type):
        self.calls.append(("put", key, content_type))
        self.objects[key] = data

    async def delete(self, key):
        self.calls.append(("delete", key))
        if self.fail_delete:
            raise RuntimeError("storage unavailable")
        self.objects.pop(key, None)

    def public_url(self, key):
        return f"https://storage.example/storage/v1/object/public/tutor-profile-photos/{key}"

    async def aclose(self):
        pass


@pytest.fixture
def env(monkeypatch):
    state = SimpleNamespace(photo_url=None, updates=[], storage=PhotoStorage())

    async def lock_photo_url(conn, tutor_id):
        assert tutor_id == 900
        return state.photo_url

    async def set_photo_url(conn, tutor_id, photo_url):
        assert tutor_id == 900
        state.photo_url = photo_url
        state.updates.append(photo_url)
        return True

    monkeypatch.setattr(tutor_profiles, "lock_profile_photo_url", lock_photo_url)
    monkeypatch.setattr(tutor_profiles, "set_profile_photo_url", set_photo_url)
    who = Who(TUTOR)
    conn = FakeConn()
    client_context = build_client(who, conn)
    client = next(client_context)
    client.app.dependency_overrides[get_profile_photo_storage] = lambda: state.storage
    yield SimpleNamespace(state=state, who=who, conn=conn, client=client)
    client_context.close()


def test_upload_sniffs_real_image_bytes_and_uses_session_tutor_path(env):
    response = env.client.post(
        "/v1/me/tutor/profile/photo", headers=HEADERS,
        files={"file": ("not-a-png.jpg", png_bytes(), "image/jpeg")},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["photo_url"].startswith("https://storage.example/storage/v1/object/public/tutor-profile-photos/profiles/900/")
    assert body["cleanup_pending"] is False
    (operation, key, mime) = env.state.storage.calls[0]
    assert operation == "put" and key.startswith("profiles/900/") and key.endswith(".png") and mime == "image/png"
    assert env.state.storage.objects[key] == png_bytes()
    assert env.state.photo_url == body["photo_url"]


def test_upload_rejects_fake_image_bytes_even_when_mime_and_extension_claim_png(env):
    response = env.client.post(
        "/v1/me/tutor/profile/photo", headers=HEADERS,
        files={"file": ("photo.png", b"not an image", "image/png")},
    )
    assert response.status_code == 422
    assert env.state.storage.calls == [] and env.state.updates == []


def test_replace_removes_only_previous_owned_photo(env):
    old_key = "profiles/900/" + "a" * 32 + ".jpg"
    env.state.photo_url = env.state.storage.public_url(old_key)
    env.state.storage.objects[old_key] = b"old"
    response = env.client.post("/v1/me/tutor/profile/photo", headers=HEADERS, files={"file": ("x.png", png_bytes(), "image/png")})
    assert response.status_code == 200 and response.json()["cleanup_pending"] is False
    assert ("delete", old_key) in env.state.storage.calls and old_key not in env.state.storage.objects


def test_legacy_external_photo_is_not_deleted_on_replacement(env):
    env.state.photo_url = "https://legacy.example/profile.jpg"
    response = env.client.post("/v1/me/tutor/profile/photo", headers=HEADERS, files={"file": ("x.png", png_bytes(), "image/png")})
    assert response.status_code == 200 and response.json()["cleanup_pending"] is False
    assert not any(call[0] == "delete" for call in env.state.storage.calls)


def test_delete_clears_own_photo_and_reports_partial_storage_cleanup(env):
    key = "profiles/900/" + "b" * 32 + ".png"
    env.state.photo_url = env.state.storage.public_url(key)
    env.state.storage.objects[key] = b"old"
    env.state.storage.fail_delete = True
    response = env.client.delete("/v1/me/tutor/profile/photo", headers=HEADERS)
    assert response.status_code == 200
    assert response.json() == {"photo_url": None, "cleanup_pending": True}
    assert env.state.photo_url is None


def test_delete_cleans_up_the_owned_object(env):
    key = "profiles/900/" + "c" * 32 + ".jpg"
    env.state.photo_url = env.state.storage.public_url(key)
    env.state.storage.objects[key] = b"old"
    response = env.client.delete("/v1/me/tutor/profile/photo", headers=HEADERS)
    assert response.status_code == 200 and response.json()["cleanup_pending"] is False
    assert env.state.photo_url is None and key not in env.state.storage.objects


def test_delete_never_removes_an_object_outside_the_tutors_path(env):
    other_key = "profiles/901/" + "d" * 32 + ".png"
    env.state.photo_url = env.state.storage.public_url(other_key)
    env.state.storage.objects[other_key] = b"other tutor"
    response = env.client.delete("/v1/me/tutor/profile/photo", headers=HEADERS)
    assert response.status_code == 200 and response.json()["cleanup_pending"] is False
    assert env.state.storage.objects[other_key] == b"other tutor"


def test_parent_cannot_upload_a_tutor_photo(env):
    env.who.user = make_user("parent")
    response = env.client.post("/v1/me/tutor/profile/photo", headers=HEADERS, files={"file": ("x.png", png_bytes(), "image/png")})
    assert response.status_code == 403 and env.state.storage.calls == []


def test_profile_patch_cannot_supply_photo_url(env):
    response = env.client.patch("/v1/me/tutor/profile", headers=HEADERS, json={"photo_url": "https://example.test/x.png"})
    assert response.status_code == 422