#!/usr/bin/env sh
# Sincroniza las copias de solo lectura de los contratos de los servicios (Art. 4.1).
# El gateway NUNCA edita estos archivos a mano.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
dst="$here/../proto"
mkdir -p "$dst"

sync_one() {
  name="$1"
  owner="$2"
  src="$here/../../$owner/proto/$name"
  [ -f "$src" ] || { echo "[proto:sync] falta el contrato del dueno: $src" >&2; exit 1; }
  cp "$src" "$dst/$name"
  echo "[proto:sync] $name sincronizado desde $owner"
}

sync_one auth.proto auth-service
sync_one viajes.proto api-viajes
sync_one delivery.proto api-delivery
