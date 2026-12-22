"""HTTP API за inexERPai. Други приложения викат същите пътища."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field

from app import __version__
from app.catalog import catalog_payload
from app.erp import erp_runtime_status, fetch_availability, live_unavailable_payload

BASE_DIR = Path(__file__).resolve().parent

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
