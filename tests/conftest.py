"""Shared fixtures: a fresh app on a temp data dir per test, and demo-data helpers."""

import pytest
from fastapi.testclient import TestClient

from kiosk.app import create_app


@pytest.fixture
def set_now(monkeypatch):
    """Pin the app clock (local time, KIOSK_TZ) for the rest of the test."""

    def _set(iso: str):
        monkeypatch.setenv("KIOSK_FAKE_NOW", iso)

    return _set


@pytest.fixture
def client(tmp_path, monkeypatch, set_now):
    monkeypatch.setenv("KIOSK_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("KIOSK_TZ", "Asia/Singapore")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("KIOSK_VERSION", raising=False)
    set_now("2026-12-01T12:00:00")
    with TestClient(create_app()) as c:
        yield c


def ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


@pytest.fixture
def make_bean(client):
    """Create a bean through the API; returns the create response's bean."""

    def _make(name="Kenya Kiambu", stock=None, kind="frozen", **fields):
        body = {"name": name, "kind": kind, **fields}
        if kind == "frozen":
            body["stock"] = {"18": 5, "15": 0} if stock is None else stock
        return ok(client.post("/api/beans", json=body))["bean"]

    return _make
