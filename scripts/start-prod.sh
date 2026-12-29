#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

HOST="${HOST:-0.0.0.0}"
PORT="${PORT:-8000}"
export SCHEDULE_HOST="${SCHEDULE_HOST:-127.0.0.1}"
export SCHEDULE_PORT="${SCHEDULE_PORT:-3001}"
export SCHEDULE_API_URL="${SCHEDULE_API_URL:-http://127.0.0.1:${SCHEDULE_PORT}}"

if [ ! -d "$ROOT/dist" ]; then
  echo "Липсва dist/. Първо: npm run build" >&2
  exit 1
fi

if [ -x "$ROOT/.venv/bin/python" ]; then
  PYTHON="$ROOT/.venv/bin/python"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON=python3
else
  PYTHON=python
fi

NODE_BIN="$ROOT/node_modules/.bin/tsx"
if [ ! -x "$NODE_BIN" ]; then
  echo "Липсва tsx. Първо: npm install" >&2
  exit 1
fi

"$NODE_BIN" src/server/index.ts &
NODE_PID=$!

cleanup() {
  kill "$NODE_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

i=0
while [ "$i" -lt 50 ]; do
  if "$PYTHON" -c "import socket; s=socket.socket(); s.settimeout(0.2); s.connect(('127.0.0.1', int('${SCHEDULE_PORT}'))); s.close()" 2>/dev/null; then
    break
  fi
  i=$((i + 1))
  sleep 0.1
done

echo "Публичен порт: http://${HOST}:${PORT}"
echo "Тестер: http://${HOST}:${PORT}/api-test"
echo "План-график: http://${HOST}:${PORT}/schedule/"
echo "Статус: http://${HOST}:${PORT}/healthz"

"$PYTHON" -m uvicorn app.main:app --host "$HOST" --port "$PORT" --proxy-headers --forwarded-allow-ips='*'
