"""Конфигурация. Не се измислят пароли и връзки към ERP."""

from __future__ import annotations

import os


def erp_sqlserver_dsn() -> str:
    """ODBC/DSN низ към SQL Server. Празен, докато операторът не го зададе."""
    return os.environ.get("ERP_SQLSERVER_DSN", "").strip()


def erp_configured() -> bool:
    """Има ли зададена връзка. Наличието на низ не означава, че f_nal е достъпна."""
    return bool(erp_sqlserver_dsn())
