# inexERPai

Малко HTTP API, което други приложения могат да викат. Има страница за тестване и документация. Новите endpoint-и се добавят в каталога, без нова страница.

Потребителският език е български.

## Локален старт

Windows: първо зависимостите в `.venv`, после `run.bat` за API тестера. План-графикът по звена се пуска отделно с `run-schedule.bat`. Синхронизация с GitHub: `sync.bat`.

```bat
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
run.bat
run-schedule.bat
sync.bat
```

Графикът чете локален `.env` с `INEX_SQL_*`. Шаблонът е `.env.example`. Файлът `.env` остава само на машината.

Linux / macOS:

```bash
python3 -m pip install -r requirements.txt
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

| Какво | Адрес |
|---|---|
| Тестер | http://127.0.0.1:8000/api-test |
| Документация | http://127.0.0.1:8000/docs |
| Каталог | http://127.0.0.1:8000/api/catalog |
| Статус | http://127.0.0.1:8000/healthz |
| План-график | http://127.0.0.1:5173 |
| API на графика | http://127.0.0.1:3001 |

## Production / Coolify

Един публичен порт **8000**. Процесът слуша на `0.0.0.0`. Vite dev не се ползва.

```bash
npm ci
npm run build
python3 -m pip install -r requirements.txt
sh scripts/start-prod.sh
```

| Какво | Адрес |
|---|---|
| Тестер | http://127.0.0.1:8000/api-test |
| План-график | http://127.0.0.1:8000/schedule/ |
| Статус | http://127.0.0.1:8000/healthz |

Графикът чете `INEX_SQL_*` от средата. Ако променливата липсва, ползва локалния `.env`. Файлът `.env` не се качва в git и не влиза в Docker image.

Локалните `run.bat` и `run-schedule.bat` остават за Windows разработка.

## Какво е недостъпно сега

В това репо няма SQL Server и няма `f_nal`. Живите ERP извиквания връщат HTTP 503 и **не** връщат измислена наличност:

- `GET /api/erp/availability?idgnm=`
- `POST /api/erp/lk/recalculate`
- `GET /api/erp/lk/shortages`
- `POST /api/erp/lk/signal`

Периодичният таймер не е пуснат, защото изисква ERP база. Предвиденият пуск е описан в `GET /api/erp/lk/schedule`.

Не се задават измислени пароли. Връзка към SQL Server ще се подава по-късно чрез `ERP_SQLSERVER_DSN`, когато има реална база.

## Преизчисли на план-графика

`POST /api/workshops/recalculate` пише в `razpad.resurs` през същото Node API и същите `INEX_SQL_*`. Записът е в една връзка и една транзакция: `SET CONTEXT_INFO 0x234`, после `UPDATE razpad SET resurs`, после `SET CONTEXT_INFO 0x0`. Така тригерът на `razpad` се пропуска само при това преизчисление. Колоната LK на план-графика показва вече генерираното LK плюс `razpad.resurs`, например `35 + 6`. Под всеки събран детайл се показват отделните поръчки в същата таблица. Колоните са Детайл, Клиент, Изделие, Срок, План, LK, ZGP и Наличност, и стоят една под друга. На събрания ред удебеленото име на детайла заема Детайл, Клиент и Изделие. Редът на поръчката пази своите колони. Срокът е `pro_por.dat2`.

Първото отваряне, смяната на звено и презареждането след бутона само четат `GET /api/workshops` и `GET /api/workshops/:id`. Те не смятат LK и не пишат `razpad.resurs`. Записът става само при натискане на **Преизчисли**.

Бутонът **Покажи сметката** само показва или скрива разбивката. При показване чете `GET /api/workshops/:id/breakdown`: план, вече генерирано LK, остатък и за всеки компонент idgnm, pril, `dbo.f_nal` и целите бройки. Този бутон не пише `razpad.resurs`.

Сметката: план на изделие `pro_izd.pril`, план на детайл `pro_izd.pril * razpad.spril`, минус вече генерираното LK. Остатъкът се ограничава с минимума от целите бройки, които `dbo.f_nal` на преките деца позволява след деление на `razpad.pril`. Компонент без положително `razpad.pril` се пропуска и не участва в сметката. Ако колона или наличност на останалите компоненти не се чете, записът спира.

## Създаване на LK от план-графика

Десен клик върху колоната LK отваря **Създай нова LK**. Една LK е за един `razpad.id`. На събран детайл с няколко поръчки командата е изключена и трябва да се избере ред на една поръчка.

- `GET /api/lk/defaults?razpadId=` само чете. Връща количеството `pro_izd.pril * razpad.pril`, Max количество `min(dbo.f_nal(idgnm))`, склада за материали `skl.kod = '09'`, цеха `lis.idskl` на `razpad.idzve`, списъка със складове и операторите.
- Складовете са `skl` с `vko = 'skl'`, `isnull(out,'') <> char(164)` и `sort <> 99`, подредени по `sort, kod, ime`.
- Операторите са активни `dom` записи с ред в `guard`. Четат се само `dom.id` и `dom.ime`. `INEX_LK_OPERATOR_ID` по избор задава оператор по подразбиране.
- `POST /api/lk` записва в ERP само с `confirm: true`. Тялото съдържа `razpadId`, цяло положително `kol`, `warehouseMatId`, `warehouseCehId` и `operatorId`. По избор `requestId` пази от двоен запис.
- Записът е в една транзакция. Номерът `nod` се заключва, `usp_elprom_LK_ZGP 'LK'` се изпълнява с активни тригери и после `opc.txt` се допълва под `context_info 0x234`. При грешка транзакцията се връща.

## Тестове

```bash
python3 -m pytest
npm test
```
