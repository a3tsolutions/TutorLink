from datetime import datetime, timedelta, timezone

import pytest

from app.core.errors import AppError
from app.schemas.disputes import DisputeCreateInput
import app.services.dispute_service as service
from tests.support import make_user


class FrozenDatetime(datetime):
    now_value = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)

    @classmethod
    def now(cls, tz=None):
        return cls.now_value if tz else cls.now_value.replace(tzinfo=None)


def test_standard_dispute_boundary_is_inclusive_at_seven_days(monkeypatch):
    monkeypatch.setattr(service, "datetime", FrozenDatetime)
    service._check_age(FrozenDatetime.now_value - timedelta(days=7), False)


def test_standard_dispute_older_than_seven_days_is_rejected(monkeypatch):
    monkeypatch.setattr(service, "datetime", FrozenDatetime)
    with pytest.raises(AppError) as error:
        service._check_age(FrozenDatetime.now_value - timedelta(days=7, microseconds=1), False)
    assert error.value.status_code == 422


def test_urgent_safety_report_may_be_older_than_seven_days(monkeypatch):
    monkeypatch.setattr(service, "datetime", FrozenDatetime)
    service._check_age(FrozenDatetime.now_value - timedelta(days=90), True)


@pytest.mark.parametrize("urgent", [False, True])
def test_future_incident_is_rejected_even_for_urgent_report(monkeypatch, urgent):
    monkeypatch.setattr(service, "datetime", FrozenDatetime)
    with pytest.raises(AppError) as error:
        service._check_age(FrozenDatetime.now_value + timedelta(seconds=1), urgent)
    assert error.value.status_code == 422


def test_dispute_payload_requires_timezone_and_rejects_user_identity_fields():
    with pytest.raises(ValueError):
        DisputeCreateInput(reason="other", description="Issue", incident_at="2026-12-04T10:00:00")
    with pytest.raises(ValueError):
        DisputeCreateInput(reason="other", description="Issue", incident_at="2026-12-04T10:00:00Z", reporter_user_id=10)


@pytest.mark.parametrize("user", [make_user("parent"), make_user("tutor"), make_user("admin", account_status="suspended")])
def test_only_active_admins_may_review_or_decide(user):
    with pytest.raises(AppError) as error:
        service._active_admin(user)
    assert error.value.status_code == 403


def test_active_admin_passes_reviewer_gate():
    service._active_admin(make_user("admin", account_status="active"))
