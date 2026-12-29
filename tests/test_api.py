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


def test_lk_create_catalog_warns_about_erp_write():
    endpoints = {item["id"]: item for item in client.get("/api/catalog").json()["endpoints"]}
    defaults = endpoints["schedule-lk-defaults"]
    assert (defaults["method"], defaults["path"]) == ("GET", "/api/lk/defaults")
    create = endpoints["schedule-lk-create"]
    assert (create["method"], create["path"]) == ("POST", "/api/lk")
    assert "ERP" in create["write_warning"]
    assert create["body"]["example"]["confirm"] is False
    assert "detail-write" in client.get("/api-test").text
    docs = client.get("/docs").text
    assert "/api/lk/defaults" in docs
    assert "usp_elprom_LK_ZGP" in docs


def test_zgp_create_catalog_warns_about_erp_write():
    endpoints = {item["id"]: item for item in client.get("/api/catalog").json()["endpoints"]}
    defaults = endpoints["schedule-zgp-defaults"]
    assert (defaults["method"], defaults["path"]) == ("GET", "/api/zgp/defaults")
    create = endpoints["schedule-zgp-create"]
    assert (create["method"], create["path"]) == ("POST", "/api/zgp")
    assert "ERP" in create["write_warning"]
    assert create["body"]["example"]["confirm"] is False
    assert "plan_grafik.godni" in create["write_warning"]
    docs = client.get("/docs").text
    assert "/api/zgp/defaults" in docs
    assert "usp_elprom_LK_ZGP 'ZGP'" in docs


def test_zgp_proxy_forwards_query_and_body():
    with patch("app.main.httpx.AsyncClient") as client_cls:
        instance = AsyncMock()
        instance.request.return_value = httpx.Response(200, json={"razpadId": 501})
        instance.__aenter__.return_value = instance
        instance.__aexit__.return_value = False
        client_cls.return_value = instance

        response = client.get("/api/zgp/defaults", params={"razpadId": "501"})
        assert response.json() == {"razpadId": 501}
        args, kwargs = instance.request.call_args
        assert args[0] == "GET" and args[1].endswith("/api/zgp/defaults")
        assert kwargs["params"] == {"razpadId": "501"}

        instance.request.return_value = httpx.Response(201, json={"ok": True, "id": 1, "nod": "2"})
        response = client.post("/api/zgp", json={"razpadId": 501, "confirm": True})
        assert response.status_code == 201
        args, kwargs = instance.request.call_args
        assert args[0] == "POST" and args[1].endswith("/api/zgp")
        assert b'"razpadId"' in kwargs["content"]
        assert kwargs["headers"]["Content-Type"] == "application/json"


def test_lk_proxy_forwards_query_and_body():
    with patch("app.main.httpx.AsyncClient") as client_cls:
        instance = AsyncMock()
        instance.request.return_value = httpx.Response(200, json={"razpadId": 501})
        instance.__aenter__.return_value = instance
        instance.__aexit__.return_value = False
        client_cls.return_value = instance

        response = client.get("/api/lk/defaults", params={"razpadId": "501"})
        assert response.json() == {"razpadId": 501}
        args, kwargs = instance.request.call_args
        assert args[0] == "GET" and args[1].endswith("/api/lk/defaults")
        assert kwargs["params"] == {"razpadId": "501"}

        instance.request.return_value = httpx.Response(201, json={"ok": True, "id": 1, "nod": "2"})
        response = client.post("/api/lk", json={"razpadId": 501, "confirm": True})
        assert response.status_code == 201
        args, kwargs = instance.request.call_args
        assert args[0] == "POST" and args[1].endswith("/api/lk")
        assert b'"razpadId"' in kwargs["content"]
        assert kwargs["headers"]["Content-Type"] == "application/json"


def test_auth_catalog_and_cookie_proxy():
    endpoints = {item["id"]: item for item in client.get("/api/catalog").json()["endpoints"]}
    assert endpoints["auth-operators"]["path"] == "/api/auth/operators"
    assert endpoints["auth-login"]["body"]["example"]["password"] == ""
    assert endpoints["auth-session"]["path"] == "/api/auth/session"
    assert endpoints["auth-logout"]["method"] == "POST"
    assert "/api/auth/login" in client.get("/docs").text

    with patch("app.main.httpx.AsyncClient") as client_cls:
        instance = AsyncMock()
        instance.request.return_value = httpx.Response(
            200,
            json={"operator": {"id": 7, "ime": "x"}},
            headers={"set-cookie": "inex_session=abc; HttpOnly; Path=/"},
        )
        instance.__aenter__.return_value = instance
        instance.__aexit__.return_value = False
        client_cls.return_value = instance

        response = client.post("/api/auth/login", json={"operatorId": 7, "password": "fixture-pw"})
        assert response.headers["set-cookie"] == "inex_session=abc; HttpOnly; Path=/"
        assert instance.request.call_args.kwargs["headers"]["X-Forwarded-For"]

        for method, path in (("get", "/api/auth/session"), ("post", "/api/auth/logout"), ("post", "/api/lk"), ("post", "/api/zgp")):
            client.cookies.clear()
            getattr(client, method)(path, headers={"cookie": "inex_session=abc"})
            args, kwargs = instance.request.call_args
            assert args[1].endswith(path)
            assert kwargs["headers"]["Cookie"] == "inex_session=abc"
        client.cookies.clear()
