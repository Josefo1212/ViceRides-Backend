#!/usr/bin/env sh
# Sincroniza la copia de solo lectura de cache.proto desde su dueño (Art. 4.1).
# La copia en auth-service/proto/cache.proto NUNCA se edita a mano.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
src="$here/../../cache-service/proto/cache.proto"
dst="$here/../proto/cache.proto"
[ -f "$src" ] || { echo "[proto:sync] falta el contrato del dueño: $src" >&2; exit 1; }
cp "$src" "$dst"
echo "[proto:sync] cache.proto sincronizado desde cache-service"
