"""Адаптер към ERP / SQL Server.

В това репо няма SQL Server, няма клиентска библиотека към ERP и няма f_nal.
Живите извиквания остават недостъпни. Не се връща измислена наличност.
"""

from __future__ import annotations

from typing import Any

from app.config import erp_configured

UNAVAILABLE_REASON = "erp_not_connected"


def erp_runtime_status() -> dict[str, Any]:
    configured = erp_configured()
    return {
        "sql_server": "configured_but_unreachable" if configured else "not_connected",
        "f_nal": "unavailable",
        "live_calls": False,
        "reason": UNAVAILABLE_REASON,
        "message": (
            "SQL Server и f_nal не са свързани към тази услуга. "
            "Живите ERP извиквания са недостъпни. Наличност не се измисля."
        ),
    }


def live_unavailable_payload(**extra: Any) -> dict[str, Any]:
    body = {
        "ok": False,
        "available": False,
        "reason": UNAVAILABLE_REASON,
        "message": erp_runtime_status()["message"],
        "erp": erp_runtime_status(),
    }
    body.update(extra)
    return body


def fetch_availability(idgnm: str) -> dict[str, Any]:
    """Договор за f_nal(idgnm). Живото извикване не се изпълнява в този срез."""
    return live_unavailable_payload(
        contract="f_nal(idgnm)",
        idgnm=idgnm,
        source="f_nal",
        result=None,
    )
