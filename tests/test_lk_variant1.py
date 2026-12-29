from datetime import date

from app.lk_variant1 import LkDataError, OrderLine, recalculate_variant1


def line(**kwargs) -> OrderLine:
    defaults = dict(
        order_id="A",
        idgnm="N1",
        qty=10,
        due_date=date(2026, 1, 10),
        supplier_id="S1",
        supplier_name="Доставчик 1",
        status="start",
        secured=False,
        kind="products",
        lk_generated=0,
    )
    defaults.update(kwargs)
    return OrderLine(**defaults)


def test_orders_by_due_date_and_whole_units():
    result = recalculate_variant1(
        [
            line(order_id="late", due_date=date(2026, 2, 1), qty=6, lk_generated=1),
            line(order_id="early", due_date=date(2026, 1, 5), qty=5, lk_generated=2),
        ],
        {"N1": 8},
        "products",
    )
    assert [item.order_id for item in result.lines] == ["early", "late"]
    early, late = result.lines
    assert early.covered == 5
    assert early.lk_display == "2 + 3"
    assert late.covered == 3
    assert late.shortage == 3
    assert late.lk_display == "1 + 2"
    assert result.confirmation_required is True
    assert result.shortages_by_supplier[0].total_qty == 3


def test_skips_secured_and_other_status_and_other_kind():
    result = recalculate_variant1(
        [
            line(order_id="ok"),
            line(order_id="secured", secured=True),
            line(order_id="other-status", status="done"),
            line(order_id="detail", kind="details"),
        ],
        {"N1": 10},
        "products",
    )
    assert [item.order_id for item in result.lines] == ["ok"]


def test_rejects_fractional_qty():
    bad = line()
    object.__setattr__(bad, "qty", 1.5)
    try:
        recalculate_variant1([bad], {"N1": 3}, "products")
    except LkDataError:
        return
    raise AssertionError("fractional qty must be rejected")


def test_shortages_grouped_by_supplier():
    result = recalculate_variant1(
        [
            line(order_id="1", supplier_id="S2", supplier_name="Бета", qty=4),
            line(order_id="2", supplier_id="S1", supplier_name="Алфа", qty=4, idgnm="N2"),
        ],
        {"N1": 1, "N2": 0},
        "products",
    )
    names = [group.supplier_name for group in result.shortages_by_supplier]
    assert names == ["Алфа", "Бета"]
    assert result.shortages_by_supplier[0].items[0].qty == 4
    assert result.shortages_by_supplier[1].items[0].qty == 3
