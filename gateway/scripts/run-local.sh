#!/usr/bin/env bash
set -euo pipefail

GATEWAY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8080}"
AUTH_UPSTREAM="${AUTH_UPSTREAM:-127.0.0.1:3001}"
VIAJES_UPSTREAM="${VIAJES_UPSTREAM:-127.0.0.1:3002}"
export PORT AUTH_UPSTREAM VIAJES_UPSTREAM

TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/vicerides-gateway-XXXXXX")"
SNIPPET="$TEMP_DIR/gateway.conf"
PRINCIPAL="$TEMP_DIR/nginx.conf"
export VR_SNIPPET="$SNIPPET"
PID=""

terminar() {
  if [ -n "$PID" ]; then
    kill -QUIT "$PID" 2>/dev/null || true
    sleep 0.3
    if kill -0 "$PID" 2>/dev/null; then
      kill -TERM "$PID" 2>/dev/null || true
    fi
    wait "$PID" 2>/dev/null || true
  fi
  rm -rf "$TEMP_DIR"
}
trap terminar EXIT TERM QUIT INT

envsubst '${PORT} ${AUTH_UPSTREAM} ${VIAJES_UPSTREAM}' \
  < "$GATEWAY_ROOT/nginx.conf.template" > "$SNIPPET"

printf 'events {}\nhttp { include "%s"; }\n' "$SNIPPET" > "$PRINCIPAL"

nginx -t -c "$PRINCIPAL" -p "$GATEWAY_ROOT"
nginx -g 'daemon off;' -c "$PRINCIPAL" -p "$GATEWAY_ROOT" &
PID=$!

wait "$PID"
