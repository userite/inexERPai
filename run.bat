@echo off
setlocal EnableExtensions
cd /d "%~dp0"

chcp 65001 >nul

if not exist ".venv\Scripts\activate.bat" goto :no_venv
call ".venv\Scripts\activate.bat"

where python >nul 2>&1
if errorlevel 1 goto :no_python

python -c "import uvicorn,fastapi" >nul 2>&1
if errorlevel 1 goto :no_deps

echo [run] Тестер / tester: http://127.0.0.1:8000/api-test
echo [run] Документация / docs: http://127.0.0.1:8000/docs
echo [run] python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
if errorlevel 1 goto :run_fail
exit /b 0

:no_venv
echo [грешка / error] Липсва .venv. Първо инсталирайте зависимостите.
echo [error] .venv is missing. Install dependencies first.
echo     python -m venv .venv
echo     .venv\Scripts\python.exe -m pip install -r requirements.txt
pause
exit /b 1

:no_python
echo [грешка / error] Python не е намерен.
echo [error] Python not found.
pause
exit /b 1

:no_deps
echo [грешка / error] Липсват зависимости. Инсталирайте ги в .venv:
echo [error] Dependencies are missing. Install them into .venv:
echo     .venv\Scripts\python.exe -m pip install -r requirements.txt
pause
exit /b 1

:run_fail
echo [грешка / error] Приложението спря с грешка.
echo [error] The app exited with an error.
pause
exit /b 1
