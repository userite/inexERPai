@echo off
setlocal EnableExtensions EnableDelayedExpansion

rem Run a temp copy so git rebase cannot rewrite this file under cmd.exe
rem (that byte-offset slip is what turns "echo" into the unknown command "cho").
if /I "%~1"=="__INEX_SYNC__" goto :sync_entry

set "SYNC_HOME=%~dp0"
if "!SYNC_HOME:~-1!"=="\" set "SYNC_HOME=!SYNC_HOME:~0,-1!"
copy /Y "%~f0" "%TEMP%\inexerpai_sync.bat" >nul 2>&1
if errorlevel 1 goto :sync_in_place
call "%TEMP%\inexerpai_sync.bat" __INEX_SYNC__ "%SYNC_HOME%"
exit /b %ERRORLEVEL%

:sync_in_place
set "SYNC_HOME=%~dp0"

:sync_entry
if /I "%~1"=="__INEX_SYNC__" if not "%~2"=="" set "SYNC_HOME=%~2"
if not defined SYNC_HOME set "SYNC_HOME=%~dp0"
if "!SYNC_HOME:~-1!"=="\" set "SYNC_HOME=!SYNC_HOME:~0,-1!"

cd /d "%SYNC_HOME%"
if errorlevel 1 goto :cd_fail

rem UTF-8 console so Bulgarian messages render in cmd / PowerShell
chcp 65001 >nul

echo [sync] inexERPai — синхронизация с GitHub (pull + push) / sync with GitHub
echo.

where git >nul 2>&1
if errorlevel 1 goto :no_git

for /f "usebackq delims=" %%b in (`git branch --show-current`) do set "BRANCH=%%b"
if not defined BRANCH goto :branch_fail
echo [sync] Клон / branch: %BRANCH%

rem --- 0) Refuse to run in the middle of a merge / rebase ---
if exist ".git\rebase-merge" goto :in_progress
if exist ".git\rebase-apply" goto :in_progress
git rev-parse -q --verify MERGE_HEAD >nul 2>&1
if not errorlevel 1 goto :in_progress

rem .env holds local secrets (for example ERP_SQLSERVER_DSN). It must never be tracked or pushed.
git ls-files --error-unmatch .env >nul 2>&1
if not errorlevel 1 goto :env_tracked

rem --- 1) Commit local edits to TRACKED files only (never git add -A) ---
git status --porcelain >nul 2>&1
if errorlevel 1 goto :status_fail

set "HAS_TRACKED="
rem -uno, not --untracked-files=no: "=" inside FOR /F is dropped and the loop sees nothing.
for /f "usebackq delims=" %%i in (`git status --porcelain -uno`) do set "HAS_TRACKED=1"

set "HAS_UNTRACKED="
for /f "usebackq delims=" %%i in (`git ls-files --others --exclude-standard`) do set "HAS_UNTRACKED=1"
if defined HAS_UNTRACKED (
    echo [внимание / warning] Нови файлове извън git — НЕ се качват:
    echo [warning] Untracked files — NOT pushed:
    for /f "usebackq delims=" %%i in (`git ls-files --others --exclude-standard`) do echo     %%i
    echo     За да ги добавите: git add ^<файл^> и пуснете sync.bat отново.
    echo     To add them: git add ^<file^> and run sync.bat again.
    echo.
)

if not defined HAS_TRACKED goto :fetch

echo [sync] Има локални промени — commit... / Local changes — committing...
git add -u
if errorlevel 1 goto :add_fail

git diff --cached --quiet
if not errorlevel 1 goto :fetch

rem This PC has no git user.name. Do not write git config; pass the author
rem already used in this repo (sabo) for this commit only.
git config --get user.name >nul 2>&1
if errorlevel 1 (
    echo [sync] Няма git user.name — commit като sabo от историята на проекта.
    echo [sync] No git user.name — committing as sabo from this repo history.
    git -c user.name=sabo -c user.email=s.sabev@inex-project.net commit -m "sync %DATE% %TIME%"
) else (
    git commit -m "sync %DATE% %TIME%"
)
if errorlevel 1 goto :commit_fail
echo [OK] Локалните промени са записани. / Local changes committed.

:fetch
rem --- 2) Fetch and integrate remote changes (fast-forward or rebase, never merge) ---
echo [sync] git fetch origin ...
git fetch origin
if errorlevel 1 goto :fetch_fail

set "BASE=origin/%BRANCH%"
git show-ref --verify --quiet "refs/remotes/origin/%BRANCH%"
if errorlevel 1 (
    set "BASE=origin/main"
    echo [sync] Няма origin/%BRANCH% — сравнявам с origin/main.
    echo [sync] No origin/%BRANCH% — comparing with origin/main.
)

set "BEHIND=0"
set "AHEAD=0"
for /f "usebackq tokens=1,2" %%a in (`git rev-list --left-right --count %BASE%...HEAD`) do (
    set "BEHIND=%%a"
    set "AHEAD=%%b"
)
echo [sync] Изостава с !BEHIND!, напред с !AHEAD! commit-а спрямо !BASE!.
echo [sync] Behind by !BEHIND!, ahead by !AHEAD! commit(s) vs !BASE!.

if "!BEHIND!"=="0" goto :push_check

if "!AHEAD!"=="0" (
    echo [sync] Издърпвам промените от GitHub ... / Pulling changes from GitHub ...
    git merge --ff-only !BASE!
    if errorlevel 1 goto :ff_fail
    goto :push_check
)

echo [sync] И двете страни имат нови commit-и — rebase върху !BASE! ...
echo [sync] Both sides have new commits — rebasing onto !BASE! ...
if exist ".git\rebase-merge" goto :in_progress
if exist ".git\rebase-apply" goto :in_progress
git rebase !BASE!
if errorlevel 1 goto :rebase_fail
goto :push_check

:push_check
rem --- 3) Push only if there is something the remote branch does not have ---
set "TO_PUSH=0"
git show-ref --verify --quiet "refs/remotes/origin/%BRANCH%"
if errorlevel 1 (
    set "TO_PUSH=1"
) else (
    for /f "usebackq" %%n in (`git rev-list --count origin/%BRANCH%..HEAD`) do set "TO_PUSH=%%n"
)

if "!TO_PUSH!"=="0" (
    echo [sync] Няма локални commit-и за качване. / Nothing to push.
    goto :done
)

echo [sync] git push -u origin %BRANCH% ...
git push -u origin "HEAD:refs/heads/%BRANCH%"
if errorlevel 1 goto :push_fail

:done
echo.
echo [OK] Синхронизацията успешна. / Sync succeeded.
echo      Другият PC: на main пуснете sync.bat за да издърпате промените.
echo      Other PC: on main run sync.bat to pull the updates.
pause
exit /b 0

:cd_fail
echo [грешка / error] Не мога да вляза в папката на проекта.
echo [error] Cannot cd to project folder.
pause
exit /b 1

:no_git
echo [грешка / error] git не е намерен в PATH.
echo [error] git was not found on PATH.
pause
exit /b 1

:branch_fail
echo [грешка / error] Не мога да определя текущия клон (detached HEAD?).
echo [error] Cannot determine current branch (detached HEAD?).
pause
exit /b 1

:in_progress
echo [грешка / error] Има незавършен merge/rebase. Не пускайте sync.bat отново още.
echo     1. git rebase --abort
echo     2. решете конфликта ръчно, git add, после пуснете sync.bat отново
echo [error] A merge/rebase is in progress. Do not rerun sync.bat yet.
echo     Abort with: git rebase --abort
echo     Resolve the conflict, git add, then run sync.bat again.
pause
exit /b 1

:env_tracked
echo [грешка / error] .env е добавен в git, а трябва да е само локален.
echo     Изпълнете: git rm --cached .env  и пуснете sync.bat отново.
echo [error] .env is tracked by git. Run: git rm --cached .env
pause
exit /b 1

:status_fail
echo [грешка / error] git status не успя.
echo [error] git status failed.
pause
exit /b 1

:add_fail
echo [грешка / error] git add не успя.
echo [error] git add failed.
pause
exit /b 1

:commit_fail
echo [грешка / error] git commit не успя.
echo [error] git commit failed.
pause
exit /b 1

:fetch_fail
echo [грешка / error] git fetch не успя (няма интернет / достъп до GitHub?).
echo [error] git fetch failed (no network / GitHub access?).
pause
exit /b 1

:ff_fail
echo [грешка / error] Не мога да издърпам промените (fast-forward не успя).
echo     Вероятно нов локален файл (извън git) съвпада с файл от GitHub.
echo     Преместете/изтрийте този файл и пуснете sync.bat отново. Нищо не е качено.
echo [error] Fast-forward pull failed (an untracked file may clash). Nothing was pushed.
echo     Move or remove that file and run sync.bat again.
pause
exit /b 1

:rebase_fail
call :abort_rebase_once
echo [грешка / error] КОНФЛИКТ при rebase. Rebase е отменен веднъж — локалните commit-и са запазени.
echo     Нищо не е качено. Не пускайте втори git rebase, докато abort не е минал.
echo [error] CONFLICT during rebase. Rebase aborted once; local commits kept; nothing pushed.
echo.
echo     Решете конфликта ръчно, git add, после sync.bat. Force push никога.
echo     Resolve manually, git add, then sync.bat. Never force-push.
if exist ".git\rebase-merge" goto :rebase_still_open
if exist ".git\rebase-apply" goto :rebase_still_open
pause
exit /b 1

:rebase_still_open
echo [грешка / error] Rebase още не е отменен. Изпълнете: git rebase --abort
echo [error] Rebase is still in progress. Run: git rebase --abort
pause
exit /b 1

:abort_rebase_once
if exist ".git\rebase-merge" goto :abort_rebase_do
if exist ".git\rebase-apply" goto :abort_rebase_do
exit /b 0

:abort_rebase_do
echo [sync] Отменям rebase веднъж / Aborting rebase once ...
git rebase --abort
exit /b 0

:push_fail
echo [грешка / error] git push не успя (някой е качил нещо междувременно или няма достъп).
echo     Пуснете sync.bat отново. Force push никога не се прави.
echo [error] git push failed (remote moved or no access). Run sync.bat again; never force-pushed.
pause
exit /b 1
