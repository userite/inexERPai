from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_and_catalog():
    health = client.get("/healthz")
    assert health.status_code == 200
    body = health.json()
    assert body["ok"] is True
    assert body["erp"]["live_calls"] is False

    catalog = client.get("/api/catalog").json()
    ids = {item["id"] for item in catalog["endpoints"]}
    assert {"erp-f-nal", "erp-lk-recalculate", "erp-lk-shortages", "schedule-lk-recalculate", "schedule-lk-breakdown"} <= ids
    breakdown = next(item for item in catalog["endpoints"] if item["id"] == "schedule-lk-breakdown")
    assert breakdown["method"] == "GET"
    assert breakdown["path"] == "/api/workshops/{id}/breakdown"
    schedule = next(item for item in catalog["endpoints"] if item["id"] == "schedule-lk-recalculate")
    assert schedule["available"] is True
    assert schedule["path"] == "/api/workshops/recalculate"
    planned = {item["id"] for item in catalog["endpoints"] if not item["available"]}
    assert "erp-f-nal" in planned


def test_availability_does_not_invent_stock():
    response = client.get("/api/erp/availability", params={"idgnm": "123"})
    assert response.status_code == 503
    body = response.json()
    assert body["ok"] is False
    assert body["result"] is None
    assert body["idgnm"] == "123"
    assert "наличност" not in str(body.get("result")).lower()


def test_recalculate_and_shortages_unavailable():
    recalc = client.post(
        "/api/erp/lk/recalculate",
        json={"variant": 1, "scope": "products", "reason": "timer"},
    )
    assert recalc.status_code == 503
    recalc_body = recalc.json()
    assert recalc_body["run_id"] is None
    assert recalc_body["reason"] == "erp_not_connected"
    assert recalc_body["trigger"] == "timer"

    shortages = client.get("/api/erp/lk/shortages", params={"run_id": "x"})
    assert shortages.status_code == 503
    body = shortages.json()
    assert body["confirmation_required"] is True
    assert body["shortages_by_supplier"] is None
    assert body["auto_write"] is False


def test_signal_unavailable_and_schedule_documented():
    signal = client.post("/api/erp/lk/signal", json={"reason": "warehouse"})
    assert signal.status_code == 503
    signal_body = signal.json()
    assert signal_body["accepted"] is False
    assert signal_body["reason"] == "erp_not_connected"
    assert signal_body["trigger"] == "warehouse"

    schedule = client.get("/api/erp/lk/schedule")
    assert schedule.status_code == 200
    body = schedule.json()
    assert body["live_timer"] is False
    assert body["live_signal"] is False


def test_pages_render():
    assert client.get("/api-test").status_code == 200
    docs = client.get("/docs")
    assert docs.status_code == 200
    assert "f_nal" in docs.text
    assert "недостъпни" in docs.text
    assert "/api/workshops/recalculate" in docs.text
    assert "razpad.resurs" in docs.text


def test_schedule_proxy_without_node_is_unavailable():
    with patch("app.main.httpx.AsyncClient") as client_cls:
        instance = AsyncMock()
        instance.request.side_effect = httpx.ConnectError("offline")
        instance.__aenter__.return_value = instance
        instance.__aexit__.return_value = False
        client_cls.return_value = instance
        response = client.get("/api/workshops")
    assert response.status_code == 503
    assert response.json()["error"]


def test_recalculate_proxy_without_node_is_unavailable():
    with patch("app.main.httpx.AsyncClient") as client_cls:
        instance = AsyncMock()
        instance.request.side_effect = httpx.ConnectError("offline")
        instance.__aenter__.return_value = instance
        instance.__aexit__.return_value = False
        client_cls.return_value = instance
        response = client.post("/api/workshops/recalculate")
    assert response.status_code == 503
    assert response.json()["error"]
