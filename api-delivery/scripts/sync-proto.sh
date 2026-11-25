#!/usr/bin/env sh
# Sincroniza las copias de solo lectura de los contratos ajenos (Art. 4.1).
# Las copias en api-delivery/proto/ NUNCA se editan a mano.
#   - auth.proto  ← dueño: auth-service
#   - cache.proto ← dueño: cache-service
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
dst="$here/../proto"
mkdir -p "$dst"

sync_one() {
  name="$1"
  owner="$2"
  src="$here/../../$owner/proto/$name"
  [ -f "$src" ] || { echo "[proto:sync] falta el contrato del dueño: $src" >&2; exit 1; }
  cp "$src" "$dst/$name"
  echo "[proto:sync] $name sincronizado desde $owner"
}

sync_one auth.proto auth-service
sync_one cache.proto cache-service
