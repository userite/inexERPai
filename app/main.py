"""HTTP API за inexERPai. Други приложения викат същите пътища."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Literal

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field

from app import __version__
from app.catalog import catalog_payload
from app.erp import erp_runtime_status, fetch_availability, live_unavailable_payload

BASE_DIR = Path(__file__).resolve().parent
SCHEDULE_DIST = BASE_DIR.parent / "dist"
SCHEDULE_API_URL = os.environ.get("SCHEDULE_API_URL", "http://127.0.0.1:3001").rstrip("/")

app = FastAPI(
    title="inexERPai",
    version=__version__,
    description="Малко API за други приложения. ERP живите извиквания са недостъпни без SQL Server.",
    docs_url="/swagger",
    redoc_url="/redoc",
)
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")
templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))


class RecalculateBody(BaseModel):
    variant: int = Field(..., description="Само вариант 1")
    scope: Literal["products", "details"]
    reason: Literal["manual", "timer", "order", "warehouse"]


class SignalBody(BaseModel):
    reason: Literal["order", "warehouse"]


def _unavailable(payload: dict[str, Any]) -> JSONResponse:
    return JSONResponse(status_code=503, content=payload)


async def _proxy_schedule(
    path: str,
    method: str = "GET",
    params: dict[str, str] | None = None,
    content: bytes | None = None,
    headers: dict[str, str] | None = None,
) -> Response:
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            upstream = await client.request(
                method,
                f"{SCHEDULE_API_URL}{path}",
                params=params,
                content=content,
                headers=headers,
            )
    except httpx.RequestError:
        return JSONResponse(
            status_code=503,
            content={"error": "API на графика не е достъпно."},
        )
    media = upstream.headers.get("content-type", "application/json; charset=utf-8")
    response = Response(content=upstream.content, status_code=upstream.status_code, media_type=media)
    for cookie in upstream.headers.get_list("set-cookie"):
        response.headers.append("set-cookie", cookie)
    if (headers and "Cookie" in headers) or "set-cookie" in upstream.headers:
        response.headers["Cache-Control"] = "no-store"
    return response


def _session_headers(request: Request) -> dict[str, str]:
    headers = {
        "X-Forwarded-For": request.client.host if request.client else "unknown",
        "X-Forwarded-Proto": request.url.scheme,
    }
    cookie = request.headers.get("cookie")
    if cookie:
        headers["Cookie"] = cookie
    return headers


async def _proxy_json(request: Request, path: str) -> Response:
    content = await request.body()
    if len(content) > 16_384:
        return JSONResponse(status_code=413, content={"error": "Заявката е твърде голяма."})
    headers = _session_headers(request)
    headers["Content-Type"] = request.headers.get("content-type", "")
    return await _proxy_schedule(path, "POST", content=content, headers=headers)


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    erp = erp_runtime_status()
    return {
        "ok": True,
        "service": "inexERPai",
        "version": __version__,
        "erp": erp,
    }


@app.get("/api/catalog")
def api_catalog() -> dict[str, Any]:
    return catalog_payload()


@app.get("/api/erp/status")
def api_erp_status() -> dict[str, Any]:
    return {"ok": True, **erp_runtime_status()}


@app.get("/api/erp/availability")
def api_availability(idgnm: str = Query(..., min_length=1)) -> JSONResponse:
    return _unavailable(fetch_availability(idgnm))


@app.post("/api/erp/lk/recalculate")
def api_lk_recalculate(body: RecalculateBody) -> JSONResponse:
    if body.variant != 1:
        raise HTTPException(status_code=400, detail="В този срез се поддържа само variant=1")
    return _unavailable(
        live_unavailable_payload(
            variant=body.variant,
            scope=body.scope,
            trigger=body.reason,
            run_id=None,
            status="unavailable",
        )
    )


@app.get("/api/erp/lk/shortages")
def api_lk_shortages(run_id: str = Query(..., min_length=1)) -> JSONResponse:
    return _unavailable(
        live_unavailable_payload(
            run_id=run_id,
            confirmation_required=True,
            auto_write=False,
            shortages_by_supplier=None,
        )
    )


@app.post("/api/erp/lk/signal")
def api_lk_signal(body: SignalBody) -> JSONResponse:
    return _unavailable(
        live_unavailable_payload(
            trigger=body.reason,
            accepted=False,
            status="unavailable",
        )
    )


@app.get("/api/erp/lk/schedule")
def api_lk_schedule() -> dict[str, Any]:
    return {
        "ok": True,
        "live_timer": False,
        "live_signal": False,
        "reason": "erp_not_connected",
        "intended_trigger": {
            "periodic": "Преизчислението е предвидено да се пуска периодично.",
            "order": "След сигнал от поръчка.",
            "warehouse": "След сигнал от склад.",
        },
        "implemented_now": (
            "Таймер и жив сигнал не се пускат, защото изискват ERP база, "
            "която не е свързана. Договорът е описан; живият пуск е недостъпен."
        ),
        "endpoints": {
            "recalculate": "POST /api/erp/lk/recalculate",
            "signal": "POST /api/erp/lk/signal",
        },
    }


@app.get("/api/workshops")
async def api_workshops() -> Response:
    return await _proxy_schedule("/api/workshops")


@app.get("/api/workshops/{workshop_id}/breakdown")
async def api_workshop_breakdown(workshop_id: int) -> Response:
    return await _proxy_schedule(f"/api/workshops/{workshop_id}/breakdown")


@app.get("/api/workshops/{workshop_id}")
async def api_workshop(workshop_id: int) -> Response:
    return await _proxy_schedule(f"/api/workshops/{workshop_id}")


@app.post("/api/workshops/recalculate")
async def api_workshop_recalculate() -> Response:
    return await _proxy_schedule("/api/workshops/recalculate", "POST")


@app.get("/api/lk/defaults")
async def api_lk_defaults(razpadId: str = Query("")) -> Response:
    return await _proxy_schedule("/api/lk/defaults", params={"razpadId": razpadId})


@app.post("/api/lk")
async def api_lk_create(request: Request) -> Response:
    return await _proxy_json(request, "/api/lk")


@app.get("/api/zgp/defaults")
async def api_zgp_defaults(razpadId: str = Query("")) -> Response:
    return await _proxy_schedule("/api/zgp/defaults", params={"razpadId": razpadId})


@app.post("/api/zgp")
async def api_zgp_create(request: Request) -> Response:
    return await _proxy_json(request, "/api/zgp")


@app.get("/api/auth/operators")
async def api_auth_operators() -> Response:
    return await _proxy_schedule("/api/auth/operators")


@app.get("/api/auth/session")
async def api_auth_session(request: Request) -> Response:
    response = await _proxy_schedule("/api/auth/session", headers=_session_headers(request))
    response.headers["Cache-Control"] = "no-store"
    return response


@app.post("/api/auth/login")
async def api_auth_login(request: Request) -> Response:
    return await _proxy_json(request, "/api/auth/login")


@app.post("/api/auth/logout")
async def api_auth_logout(request: Request) -> Response:
    return await _proxy_schedule("/api/auth/logout", "POST", headers=_session_headers(request))


@app.get("/", response_class=HTMLResponse)
def home(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(
        request,
        "api_test.html",
        {"page": "test"},
    )


@app.get("/api-test", response_class=HTMLResponse)
def api_test(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(
        request,
        "api_test.html",
        {"page": "test"},
    )


@app.get("/docs", response_class=HTMLResponse)
def docs_page(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(
        request,
        "docs.html",
        {"page": "docs", "catalog": catalog_payload()},
    )


if SCHEDULE_DIST.is_dir():
    app.mount("/schedule", StaticFiles(directory=SCHEDULE_DIST, html=True), name="schedule")
