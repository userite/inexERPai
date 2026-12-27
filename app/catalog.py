"""Каталог на API. Тестерът и документацията четат същия списък.

Нов endpoint се добавя с един запис тук. Страницата не се преработва.
"""

from __future__ import annotations

from typing import Any

CATALOG_VERSION = 1

GROUPS = [
    {"id": "service", "title": "Услуга"},
    {"id": "schedule", "title": "План-график"},
    {"id": "erp", "title": "ERP / inexERP"},
]

ENDPOINTS: list[dict[str, Any]] = [
    {
        "id": "healthz",
        "group": "service",
        "method": "GET",
        "path": "/healthz",
        "title": "Статус на услугата",
        "summary": "Проверява дали HTTP услугата работи и дали ERP е свързан.",
        "available": True,
        "unavailable_reason": None,
        "params": [],
        "body": None,
        "success_status": 200,
    },
    {
        "id": "catalog",
        "group": "service",
        "method": "GET",
        "path": "/api/catalog",
        "title": "Каталог на API",
        "summary": "Машинночетим списък на договорите за тестера и документацията.",
        "available": True,
        "unavailable_reason": None,
        "params": [],
        "body": None,
        "success_status": 200,
    },
    {
        "id": "schedule-lk-breakdown",
        "group": "schedule",
        "method": "GET",
        "path": "/api/workshops/{id}/breakdown",
        "title": "Сметка на LK за звено",
        "summary": "Показва плана, вече генерираното LK, остатъка и компонентите на всеки ред. Само чете. Не пише razpad.resurs.",
        "available": True,
        "unavailable_reason": None,
        "params": [
            {
                "name": "id",
                "in": "path",
                "required": True,
                "type": "integer",
                "description": "Номер на звеното",
            },
        ],
        "body": None,
        "success_status": 200,
        "contract": {
            "writes": None,
            "plan": "изделие: pro_izd.pril; детайл: pro_izd.pril * razpad.spril",
            "generated_lk": "SUM(opc.dvikol) WHERE opc.vid = '>' GROUP BY opc.idrazpad",
            "remainder": "план минус вече генерирано LK",
            "components": "idgnm, razpad.pril, dbo.f_nal, цели бройки = f_nal / pril надолу",
            "rules": [
                "само показване",
                "не пише razpad.resurs",
                "компонент без положително razpad.pril се показва и не влиза в целите бройки",
                "липсваща наличност остава празна, без измислено число",
            ],
        },
    },
    {
        "id": "schedule-lk-recalculate",
        "group": "schedule",
        "method": "POST",
        "path": "/api/workshops/recalculate",
        "title": "Преизчисли LK на план-графика",
        "summary": "Записва в razpad.resurs целите бройки, които складът на компонентите още позволява. Екранът показва вече пуснатото LK плюс razpad.resurs.",
        "available": True,
        "unavailable_reason": None,
        "params": [],
        "body": None,
        "success_status": 200,
        "contract": {
            "writes": "razpad.resurs",
            "display": "35 + 6",
            "generated_lk": "SUM(opc.dvikol) WHERE opc.vid = '>' GROUP BY opc.idrazpad",
            "plan": "изделие: pro_izd.pril; детайл: pro_izd.pril * razpad.spril",
            "stock": "dbo.f_nal(idgnm) на преките деца razpad.idfat",
            "rules": [
                "план минус вече генерирано LK",
                "остатъкът се ограничава с минимума от целите бройки, които дава наличността на всеки компонент, разделена на razpad.pril",
                "компонент без положително razpad.pril се пропуска и не спира преизчислението",
                "само цели единици",
                "следващо натискане презаписва razpad.resurs с текущата стойност",
                "записът е в една връзка и транзакция: SET CONTEXT_INFO 0x234, UPDATE razpad SET resurs, SET CONTEXT_INFO 0x0",
                "ако колона или наличност на компонент не може да се прочете, записът спира",
            ],
        },
    },
    {
        "id": "schedule-lk-defaults",
        "group": "schedule",
        "method": "GET",
        "path": "/api/lk/defaults",
        "title": "Данни за нова LK",
        "summary": "Връща стойностите по подразбиране за нова LK на един razpad.id, складовете и операторите. Само чете.",
        "available": True,
        "unavailable_reason": None,
        "params": [
            {
                "name": "razpadId",
                "in": "query",
                "required": True,
                "type": "integer",
                "description": "razpad.id на един стартиран ред",
            },
        ],
        "body": None,
        "success_status": 200,
        "contract": {
            "writes": None,
            "kol": "pro_izd.pril * razpad.pril; за изделие vid = 'I' с razpad.pril null е pro_izd.pril",
            "maxKol": "min(dbo.f_nal(idgnm)) от razpad, където vid != 'M', f_bottom is null и razpad.id е в (id, idfat)",
            "warehouseMatId": "skl с vko = 'skl' и kod = '09'",
            "warehouseCehId": "lis.idskl на razpad.idzve",
            "warehouses": "skl.id, kod, ime при vko = 'skl', isnull(out,'') <> char(164) и sort <> 99",
            "operators": "dom.id и dom.ime при isnull(dom.out,'') <> char(164) и ред в guard",
            "operatorId": "INEX_LK_OPERATOR_ID, ако е зададен и е в списъка, иначе null",
            "rules": [
                "само четене",
                "stockWarning е true при maxKol <= 0 или липсваща стойност",
                "noLinesWarning е true, когато няма подходящи деца за dvi",
                "от dom се четат само id и ime",
            ],
        },
    },
    {
        "id": "schedule-lk-create",
        "group": "schedule",
        "method": "POST",
        "path": "/api/lk",
        "title": "Създай нова LK (запис в ERP)",
        "summary": "Създава истинска LK в ERP чрез usp_elprom_LK_ZGP за един razpad.id.",
        "available": True,
        "unavailable_reason": None,
        "write_warning": "Внимание: това извикване записва в ERP. Създава нова LK и променя opc, dvi, opp, ppp и наличностите в mes.",
        "params": [],
        "body": {
            "content_type": "application/json",
            "example": {
                "razpadId": None,
                "kol": None,
                "warehouseMatId": None,
                "warehouseCehId": None,
                "operatorId": None,
                "confirm": False,
                "requestId": "",
            },
            "fields": [
                {"name": "razpadId", "required": True, "type": "integer", "description": "razpad.id на един стартиран ред; idgnm се чете от сървъра"},
                {"name": "kol", "required": True, "type": "integer", "description": "Количество, положително цяло число"},
                {"name": "warehouseMatId", "required": True, "type": "integer", "description": "Склад Материали, skl.id"},
                {"name": "warehouseCehId", "required": True, "type": "integer", "description": "Цех, skl.id"},
                {"name": "operatorId", "required": True, "type": "integer", "description": "Оператор dom.id, активен и с ред в guard. Може да липсва само ако е зададен INEX_LK_OPERATOR_ID"},
                {"name": "confirm", "required": True, "type": "boolean", "description": "Трябва да е true. Без него нищо не се записва"},
                {"name": "requestId", "required": False, "type": "string", "description": "Ключ срещу двоен запис, 8–64 знака"},
            ],
        },
        "success_status": 201,
        "contract": {
            "writes": "opc, dvi, opp, ppp; mes чрез тригерите",
            "procedure": "exec usp_elprom_LK_ZGP 'LK', @idusr, null, @idrazpad, @idgnm, @idskl_mat, @idskl_ceh, @kol, null",
            "response": {"ok": True, "id": "opc.id", "nod": "opc.nod", "razpadId": "razpad.id"},
            "rules": [
                "една LK за един razpad.id",
                "записът започва само с confirm: true",
                "процедурата върви с активни тригери",
                "след нея opc.txt се допълва под context_info 0x234 в същата връзка и контекстът се нулира",
                "всичко е в една транзакция; уеб записите се нареждат един след друг чрез sp_getapplock",
                "приключен период връща 409 и не създава LK",
                "при грешка от процедурата транзакцията се връща и не се търси по-стара LK",
                "двоен запис за същия ред или същия requestId се спира",
            ],
        },
    },
    {
        "id": "erp-status",
        "group": "erp",
        "method": "GET",
        "path": "/api/erp/status",
        "title": "Статус на ERP връзката",
        "summary": "Казва дали SQL Server и f_nal са достъпни. Не връща складови данни.",
        "available": True,
        "unavailable_reason": None,
        "params": [],
        "body": None,
        "success_status": 200,
    },
    {
        "id": "erp-f-nal",
        "group": "erp",
        "method": "GET",
        "path": "/api/erp/availability",
        "title": "Наличност f_nal(idgnm)",
        "summary": "Справка за наличност по номенклатура. Живото извикване чака SQL Server и f_nal.",
        "available": False,
        "unavailable_reason": "SQL Server и f_nal не са в това репо. Живата справка е недостъпна. Наличност не се измисля.",
        "params": [
            {
                "name": "idgnm",
                "in": "query",
                "required": True,
                "type": "string",
                "description": "Идентификатор на номенклатура",
            }
        ],
        "body": None,
        "success_status": 200,
        "live_status": 503,
        "contract": {
            "function": "f_nal(idgnm)",
            "request": "GET /api/erp/availability?idgnm=<номенклатура>",
            "unavailable_response": {
                "ok": False,
                "available": False,
                "reason": "erp_not_connected",
                "idgnm": "<подаденото idgnm>",
                "source": "f_nal",
                "result": None,
            },
            "success_response_when_erp_exists": {
                "ok": True,
                "idgnm": "<подаденото idgnm>",
                "source": "f_nal",
                "result": "<стойността, върната от f_nal>",
            },
        },
    },
    {
        "id": "erp-lk-recalculate",
        "group": "erp",
        "method": "POST",
        "path": "/api/erp/lk/recalculate",
        "title": "Преизчисление LK, вариант 1",
        "summary": "Пуска преизчисление за неосигурени поръчки със статус start. Живият пуск чака ERP данни.",
        "available": False,
        "unavailable_reason": "Преизчислението изисква поръчки, LK и f_nal от ERP. Живият пуск е недостъпен.",
        "params": [],
        "body": {
            "content_type": "application/json",
            "example": {"variant": 1, "scope": "products", "reason": "manual"},
            "fields": [
                {
                    "name": "variant",
                    "required": True,
                    "type": "integer",
                    "description": "Само вариант 1 в този срез",
                },
                {
                    "name": "scope",
                    "required": True,
                    "type": "string",
                    "description": "products = цели изделия; details = само детайли",
                },
                {
                    "name": "reason",
                    "required": True,
                    "type": "string",
                    "description": "manual | timer | order | warehouse",
                },
            ],
        },
        "success_status": 200,
        "live_status": 503,
        "contract": {
            "rules": [
                "само неосигурени поръчки със статус start",
                "подреждане по падеж",
                "само цели изделия или само детайли",
                "LK се показва като вече генерирани плюс още колко могат да се пуснат",
            ],
            "unavailable_response": {
                "ok": False,
                "available": False,
                "reason": "erp_not_connected",
                "run_id": None,
                "status": "unavailable",
            },
        },
    },
    {
        "id": "erp-lk-shortages",
        "group": "erp",
        "method": "GET",
        "path": "/api/erp/lk/shortages",
        "title": "Липси по доставчик",
        "summary": "Показва липси по доставчик след преизчисление. Потвърждава ги човек. Нищо не се записва автоматично.",
        "available": False,
        "unavailable_reason": "Липсите идват от живо преизчисление върху ERP данни. Дотогава договорът е само показан.",
        "params": [
            {
                "name": "run_id",
                "in": "query",
                "required": True,
                "type": "string",
                "description": "Идентификатор на пускане на преизчислението",
            }
        ],
        "body": None,
        "success_status": 200,
        "live_status": 503,
        "contract": {
            "confirmation_required": True,
            "auto_write": False,
            "unavailable_response": {
                "ok": False,
                "available": False,
                "reason": "erp_not_connected",
                "confirmation_required": True,
                "shortages_by_supplier": None,
            },
        },
    },
    {
        "id": "erp-lk-signal",
        "group": "erp",
        "method": "POST",
        "path": "/api/erp/lk/signal",
        "title": "Сигнал от поръчка или склад",
        "summary": "Предвиден вход за преизчисление след сигнал. Живият пуск чака ERP.",
        "available": False,
        "unavailable_reason": "Сигналът трябва да пусне преизчисление върху ERP данни. Живият пуск е недостъпен.",
        "params": [],
        "body": {
            "content_type": "application/json",
            "example": {"reason": "order"},
            "fields": [
                {
                    "name": "reason",
                    "required": True,
                    "type": "string",
                    "description": "order | warehouse",
                }
            ],
        },
        "success_status": 202,
        "live_status": 503,
    },
    {
        "id": "erp-lk-schedule",
        "group": "erp",
        "method": "GET",
        "path": "/api/erp/lk/schedule",
        "title": "Предвиден периодичен пуск",
        "summary": "Описва кога трябва да се пуска преизчислението. Таймерът не работи без ERP база.",
        "available": True,
        "unavailable_reason": None,
        "params": [],
        "body": None,
        "success_status": 200,
    },
]


def catalog_payload() -> dict[str, Any]:
    live_ids = [item["id"] for item in ENDPOINTS if item["available"]]
    planned_ids = [item["id"] for item in ENDPOINTS if not item["available"]]
    return {
        "catalog_version": CATALOG_VERSION,
        "groups": GROUPS,
        "endpoints": ENDPOINTS,
        "live_ids": live_ids,
        "planned_ids": planned_ids,
        "notes": [
            "Нов endpoint се добавя като запис в каталога.",
            "available=false значи показан договор без живо ERP извикване.",
            "Наличност не се измисля, докато SQL Server и f_nal не са свързани.",
        ],
    }


def endpoint_by_id(endpoint_id: str) -> dict[str, Any] | None:
    for item in ENDPOINTS:
        if item["id"] == endpoint_id:
            return item
    return None
