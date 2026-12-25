"""Преизчисление LK, вариант 1.

Работи само върху подадени данни. Не чете склад и не измисля наличност.
Живият пуск остава недостъпен, докато няма ERP данни и f_nal.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Iterable, Literal

Scope = Literal["products", "details"]


class LkDataError(ValueError):
    """Невалидни входни данни за вариант 1."""


@dataclass(frozen=True)
class OrderLine:
    order_id: str
    idgnm: str
    qty: int
    due_date: date
    supplier_id: str
    supplier_name: str
    status: str
    secured: bool
    kind: Scope
    lk_generated: int


@dataclass
class LineResult:
    order_id: str
    idgnm: str
    due_date: date
    qty: int
    lk_generated: int
    can_start_more: int
    lk_display: str
    covered: int
    shortage: int
    supplier_id: str
    supplier_name: str


@dataclass
class ShortageItem:
    order_id: str
    idgnm: str
    qty: int
    due_date: date


@dataclass
class SupplierShortage:
    supplier_id: str
    supplier_name: str
    items: list[ShortageItem] = field(default_factory=list)

    @property
    def total_qty(self) -> int:
        return sum(item.qty for item in self.items)


@dataclass
class RecalcResult:
    variant: int
    scope: Scope
    lines: list[LineResult]
    shortages_by_supplier: list[SupplierShortage]
    confirmation_required: bool


def _require_whole(name: str, value: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise LkDataError(f"{name} трябва да е цяло число")
    if value < 0:
        raise LkDataError(f"{name} не може да е отрицателно")
    return value


def recalculate_variant1(
    lines: Iterable[OrderLine],
    stock_by_idgnm: dict[str, int],
    scope: Scope,
) -> RecalcResult:
    """Вариант 1: неосигурени поръчки със статус start, по падеж, цели единици.

    stock_by_idgnm трябва да идва от реален източник (f_nal). Функцията не
    чете склад и не измисля стойности. Липсващ ключ в подадения речник се
    брои като 0 при разпределението.
    """
    if scope not in ("products", "details"):
        raise LkDataError("scope трябва да е products или details")

    stock: dict[str, int] = {}
    for idgnm, qty in stock_by_idgnm.items():
        stock[str(idgnm)] = _require_whole(f"stock[{idgnm}]", qty)

    eligible: list[OrderLine] = []
    for line in lines:
        _require_whole("qty", line.qty)
        _require_whole("lk_generated", line.lk_generated)
        if line.status == "start" and not line.secured and line.kind == scope:
            eligible.append(line)

    eligible.sort(key=lambda item: (item.due_date, item.order_id, item.idgnm))

    remaining = dict(stock)
    results: list[LineResult] = []
    grouped: dict[tuple[str, str], SupplierShortage] = {}

    for line in eligible:
        have = remaining.get(line.idgnm, 0)
        covered = min(line.qty, have)
        remaining[line.idgnm] = have - covered
        can_start_more = max(0, covered - line.lk_generated)
        shortage = line.qty - covered
        results.append(
            LineResult(
                order_id=line.order_id,
                idgnm=line.idgnm,
                due_date=line.due_date,
                qty=line.qty,
                lk_generated=line.lk_generated,
                can_start_more=can_start_more,
                lk_display=f"{line.lk_generated} + {can_start_more}",
                covered=covered,
                shortage=shortage,
                supplier_id=line.supplier_id,
                supplier_name=line.supplier_name,
            )
        )
        if shortage:
            key = (line.supplier_id, line.supplier_name)
            bucket = grouped.get(key)
            if bucket is None:
                bucket = SupplierShortage(
                    supplier_id=line.supplier_id,
                    supplier_name=line.supplier_name,
                )
                grouped[key] = bucket
            bucket.items.append(
                ShortageItem(
                    order_id=line.order_id,
                    idgnm=line.idgnm,
                    qty=shortage,
                    due_date=line.due_date,
                )
            )

    shortages = sorted(grouped.values(), key=lambda s: (s.supplier_name, s.supplier_id))
    return RecalcResult(
        variant=1,
        scope=scope,
        lines=results,
        shortages_by_supplier=shortages,
        confirmation_required=True,
    )


def result_to_dict(result: RecalcResult) -> dict:
    return {
        "variant": result.variant,
        "scope": result.scope,
        "confirmation_required": result.confirmation_required,
        "lines": [
            {
                "order_id": line.order_id,
                "idgnm": line.idgnm,
                "due_date": line.due_date.isoformat(),
                "qty": line.qty,
                "lk_generated": line.lk_generated,
                "can_start_more": line.can_start_more,
                "lk_display": line.lk_display,
                "covered": line.covered,
                "shortage": line.shortage,
                "supplier_id": line.supplier_id,
                "supplier_name": line.supplier_name,
            }
            for line in result.lines
        ],
        "shortages_by_supplier": [
            {
                "supplier_id": group.supplier_id,
                "supplier_name": group.supplier_name,
                "total_qty": group.total_qty,
                "items": [
                    {
                        "order_id": item.order_id,
                        "idgnm": item.idgnm,
                        "qty": item.qty,
                        "due_date": item.due_date.isoformat(),
                    }
                    for item in group.items
                ],
            }
            for group in result.shortages_by_supplier
        ],
    }
