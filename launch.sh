#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-4747}"
URL="http://127.0.0.1:${PORT}"

if ! curl -sf "$URL/api/state" >/dev/null 2>&1; then
  nohup node "$APP_DIR/server.js" >/tmp/botdesk.log 2>&1 &
  for _ in $(seq 1 25); do
    if curl -sf "$URL/api/state" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

if command -v brave-browser >/dev/null 2>&1; then
  exec brave-browser --app="$URL"
elif command -v chromium >/dev/null 2>&1; then
  exec chromium --app="$URL"
elif command -v google-chrome >/dev/null 2>&1; then
  exec google-chrome --app="$URL"
elif command -v open >/dev/null 2>&1; then
  exec open "$URL"
else
  exec xdg-open "$URL"
fi
