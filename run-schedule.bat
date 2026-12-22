@echo off
setlocal EnableExtensions
cd /d "%~dp0"

chcp 65001 >nul

where node >nul 2>&1
if errorlevel 1 goto :no_node

where npm >nul 2>&1
if errorlevel 1 goto :no_npm

if not exist ".env" goto :no_env

if not exist "node_modules\" (
    echo [schedule] Инсталирам Node зависимости...
    echo [schedule] Installing Node dependencies...
    call npm install
    if errorlevel 1 goto :install_fail
)

echo [schedule] Производствен график / schedule: http://127.0.0.1:5173
echo [schedule] API на графика / schedule API: http://127.0.0.1:3001
echo [schedule] API тестерът остава отделно: run.bat на http://127.0.0.1:8000/api-test
echo [schedule] API tester stays separate: run.bat at http://127.0.0.1:8000/api-test
call npm run dev
if errorlevel 1 goto :run_fail
exit /b 0

:no_node
echo [грешка / error] Node.js не е намерен.
echo [error] Node.js was not found.
pause
exit /b 1

:no_npm
echo [грешка / error] npm не е намерен.
echo [error] npm was not found.
pause
exit /b 1

:no_env
echo [грешка / error] Липсва локален .env с INEX_SQL_* настройки.
echo     Копирайте .env.example към .env и попълнете връзката. Не качвайте .env.
echo [error] Local .env with INEX_SQL_* settings is missing.
echo     Copy .env.example to .env and fill the connection. Do not commit .env.
pause
exit /b 1

:install_fail
echo [грешка / error] npm install не успя.
echo [error] npm install failed.
pause
exit /b 1

:run_fail
echo [грешка / error] Графикът спря с грешка.
echo [error] The schedule stopped with an error.
pause
exit /b 1
