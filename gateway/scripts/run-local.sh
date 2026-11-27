#!/usr/bin/env bash
set -euo pipefail

GATEWAY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8080}"
AUTH_UPSTREAM="${AUTH_UPSTREAM:-127.0.0.1:3001}"
VIAJES_UPSTREAM="${VIAJES_UPSTREAM:-127.0.0.1:3002}"
DELIVERY_UPSTREAM="${DELIVERY_UPSTREAM:-127.0.0.1:3003}"
GATEWAY_UPSTREAM_HOST="${GATEWAY_UPSTREAM_HOST:-127.0.0.1}"
GATEWAY_UPSTREAM_PORT="${GATEWAY_UPSTREAM_PORT:-3000}"
export PORT AUTH_UPSTREAM VIAJES_UPSTREAM DELIVERY_UPSTREAM GATEWAY_UPSTREAM_HOST GATEWAY_UPSTREAM_PORT

# El traductor es un proceso local independiente: Nginx sigue siendo el unico borde.
AUTH_GRPC_ADDRESS="${AUTH_GRPC_ADDRESS:-127.0.0.1:50051}"
VIAJES_GRPC_ADDRESS="${VIAJES_GRPC_ADDRESS:-127.0.0.1:50053}"
DELIVERY_GRPC_ADDRESS="${DELIVERY_GRPC_ADDRESS:-127.0.0.1:50054}"
GRPC_TIMEOUT_MS="${GRPC_TIMEOUT_MS:-5000}"
LOG_LEVEL="${LOG_LEVEL:-info}"
export AUTH_GRPC_ADDRESS VIAJES_GRPC_ADDRESS DELIVERY_GRPC_ADDRESS GRPC_TIMEOUT_MS LOG_LEVEL

TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/vicerides-gateway-XXXXXX")"
SNIPPET="$TEMP_DIR/gateway.conf"
PRINCIPAL="$TEMP_DIR/nginx.conf"
export VR_SNIPPET="$SNIPPET"
NGINX_PID=""
TRANSLATOR_PID=""

detener() {
  if [ -n "$NGINX_PID" ]; then
    kill -QUIT "$NGINX_PID" 2>/dev/null || true
  fi
  if [ -n "$TRANSLATOR_PID" ]; then
    kill -TERM "$TRANSLATOR_PID" 2>/dev/null || true
  fi
  # Los traps de sh pueden ejecutarse solo despues de que termine un sleep hijo.
  sleep 1.2
  if [ -n "$NGINX_PID" ] && kill -0 "$NGINX_PID" 2>/dev/null; then
    kill -TERM "$NGINX_PID" 2>/dev/null || true
  fi
  if [ -n "$TRANSLATOR_PID" ] && kill -0 "$TRANSLATOR_PID" 2>/dev/null; then
    kill -KILL "$TRANSLATOR_PID" 2>/dev/null || true
  fi
  if [ -n "$NGINX_PID" ]; then
    wait "$NGINX_PID" 2>/dev/null || true
  fi
  if [ -n "$TRANSLATOR_PID" ]; then
    wait "$TRANSLATOR_PID" 2>/dev/null || true
  fi
  rm -rf "$TEMP_DIR"
}
trap detener EXIT TERM QUIT INT

if [ ! -f "$GATEWAY_ROOT/dist/index.js" ]; then
  echo "[run-local] falta $GATEWAY_ROOT/dist/index.js; ejecuta pnpm --dir gateway run build" >&2
  exit 1
fi

envsubst '${PORT} ${AUTH_UPSTREAM} ${VIAJES_UPSTREAM} ${DELIVERY_UPSTREAM} ${GATEWAY_UPSTREAM_HOST} ${GATEWAY_UPSTREAM_PORT}' \
  < "$GATEWAY_ROOT/nginx.conf.template" > "$SNIPPET"

printf 'events {}\nhttp { include "%s"; }\n' "$SNIPPET" > "$PRINCIPAL"

nginx -t -c "$PRINCIPAL" -p "$GATEWAY_ROOT"

(
  cd "$GATEWAY_ROOT"
  HOST="$GATEWAY_UPSTREAM_HOST" PORT="$GATEWAY_UPSTREAM_PORT" \
    exec node dist/index.js
) &
TRANSLATOR_PID=$!

nginx -g 'daemon off;' -c "$PRINCIPAL" -p "$GATEWAY_ROOT" &
NGINX_PID=$!

wait "$NGINX_PID"
