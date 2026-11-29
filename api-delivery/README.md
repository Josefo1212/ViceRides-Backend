# api-delivery — base del microservicio de Delivery (spec 020)

Estado: Fase 4 implementada y **conectada a MongoDB Atlas de desarrollo** para
inspección y migración controlada del dominio de delivery. El código, las pruebas
unitarias, las de contrato y las de integración están en verde. Los AC
vinculados a MongoDB (AC-003/004/014/015), la DML RBAC (AC-013) y el arnés
condicionado (AC-016) se dan por superados; el humo HTTP con los servicios
externos en marcha también se ejecutó. Los importes usan `Decimal128` con
backfill aplicado en desarrollo. Los detalles quedan al final.

La DML `013_delivery_actions.sql` se aplicó en **Neon de desarrollo** y la caché
RBAC se recargó por gRPC (`59` actions / `179` permisos, 15 descriptores
`Delivery`). La ampliación `014_delivery_calificar.sql` está preparada para
llevar el catálogo a `60/181` y aún **no se ha aplicado**: requiere ejecutar la
DML y recargar `cache-service` antes de exponer `CALIFICAR_PEDIDO`. El cambio de
esquema en MongoDB y la DML quedan registrados en `bitacora.md`. No se conectó a
producción ni se cargó el DW.

## Arranque

Requisitos: Node >= 22, pnpm 12.21.0, `auth-service` (JWKS/gRPC en `:50051`) y
`cache-service` (gRPC en `:50052`). El arranque real necesita además el cluster
MongoDB Atlas de **desarrollo** configurado en `MONGO_URI`; sin esos servicios,
`loadConfig`/`startServer` fallan rápido sin escuchar (Q2).

```bash
cd api-delivery
pnpm install
cp .env.example .env          # rellenar MONGO_URI, JWT_ISSUER y JWT_AUDIENCE
pnpm run typecheck
pnpm test
pnpm run test:contract
pnpm run build
pnpm run dev                  # solo cuando la BD y los gRPC estén disponibles
pnpm run proto:sync           # copias de solo lectura; no editar los .proto aquí
```

Orden de arranque: configuración → MongoDB (`connect`/`ping`/`ensureIndexes`
con `schemaVersion = 2`) → JWKS por gRPC → `JwtVerifier` →
`security.refreshBo()` → `buildApp()` → `listen()` en `HOST:PORT`. `/healthz`
responde mientras el proceso vive; `/readyz` responde `200` solo tras completar
esa secuencia. Ante `SIGTERM`/`SIGINT` se cierra HTTP → canales gRPC → MongoDB
una sola vez.

## Variables de entorno

Copiar `.env.example` a `.env` (nunca versionar `.env`). Este servicio **no usa
PostgreSQL**: no existe `DATABASE_URL`.

| Variable | Obligatoria | Default | Uso |
|---|---|---|---|
| `NODE_ENV` | no | `development` | `development`, `test` o `production` |
| `SERVICE_NAME` | no | `api-delivery` | nombre en logs JSON |
| `HOST` / `PORT` | no | `0.0.0.0` / `3003` | HTTP directo del microservicio |
| `GRPC_PORT` | no | `50054` | `DeliveryService.Execute` para el traductor del gateway |
| `LOG_LEVEL` | no | `info` | nivel de pino |
| `AUTH_GRPC_ADDRESS` / `AUTH_GRPC_TIMEOUT_MS` | no | `127.0.0.1:50051` / `2000` | JWKS por gRPC |
| `CACHE_GRPC_ADDRESS` / `CACHE_GRPC_TIMEOUT_MS` | no | `127.0.0.1:50052` / `2000` | resolución RBAC por gRPC |
| `JWT_ISSUER` / `JWT_AUDIENCE` | **sí** | — | verificación local del access token |
| `MONGO_URI` | **sí** | — | cadena `mongodb://` o `mongodb+srv://` de desarrollo |
| `MONGO_DB_NAME` | no | `db_delivery` | base propia del servicio |
| `MONGODB_TIMEOUT_MS` / `MONGODB_MAX_POOL_SIZE` | no | `5000` / `10` | pool pequeño |
| `MONGODB_TEST_URI` | no | — | solo integración (Q3): sin ella se omite con aviso; nunca producción ni DW |

La configuración inválida nombra la variable afectada sin imprimir su valor.

## Dinero exacto

Los importes (`precio_unitario_usd`, `subtotal_usd`, `precio_usd`,
`subtotal_items_usd`, `tarifa_envio_usd`, `descuento_usd`, `monto_total_usd`,
`monto_pagado` y `tasa_cambio`) viajan en HTTP como **cadenas decimales** con
hasta dos decimales (`"12.30"`; nunca JSON `number`) y se guardan en MongoDB
como BSON `decimal` (`Decimal128`). Zod transforma la cadena y los BOs
normalizan/canonizan a dos decimales antes de escribir; las respuestas de
`/execute` serializan todo `Decimal128` anidado de vuelta a cadena, sin
`$numberDecimal`. Un número JSON en cualquier importe responde `400
VALIDATION_ERROR`.

La migración controlada está en `scripts/migrate-decimal128.mjs`:
`pnpm run db:migrate:decimal128` informa en modo seco y
`ALLOW_DECIMAL128_MIGRATION=1 pnpm run db:migrate:decimal128 -- --apply` aplica
el backfill y los validadores `$jsonSchema`. El usuario de desarrollo carece de
permiso `collMod`; allí se usa `--apply --backfill-only` y los validadores
quedan para un rol con privilegios de administrador de colección. Ese rol se
puede pasar solo para `collMod` con `MONGO_ADMIN_URI=<uri-admin>` (mismo clúster
que `MONGO_URI`); la credencial no se guarda en el repo.

## Actions

| Action | Destino | Estado |
|---|---|---|
| `GET_DELIVERY_CONTEXT` | `Delivery/Contexto/miContexto` | Implementada y autorizada (9 perfiles) |
| `CREAR_PEDIDO` | `Delivery/Pedidos/crear` | Implementada y autorizada (`ClienteDelivery`, `Superusuario`) |
| `OBTENER_PEDIDO` | `Delivery/Pedidos/obtener` | Implementada; solo el dueño del pedido |
| `LISTAR_MIS_PEDIDOS` | `Delivery/Pedidos/listarMios` | Implementada |
| `LISTAR_PEDIDOS_POR_COMERCIO` | `Delivery/Pedidos/listarPorComercio` | Implementada |
| `LISTAR_PEDIDOS_POR_ESTADO` | `Delivery/Pedidos/listarPorEstado` | Implementada |
| `CAMBIAR_ESTADO_PEDIDO` | `Delivery/Pedidos/cambiarEstado` | Implementada; exige `cancelado_por` al cancelar |
| `ASIGNAR_REPARTIDOR` | `Delivery/Pedidos/asignarRepartidor` | Implementada; por defecto el `email` del JWT. Escribe `fecha_asignacion` y mantiene `SOLICITADO` |
| `CALIFICAR_PEDIDO` | `Delivery/Pedidos/calificar` | Implementada; solo el dueño, pedido `COMPLETADO`, una sola vez, notas 1..5 |
| `CREAR_COMERCIO` | `Delivery/Comercios/crear` | Implementada; baja lógica por `activo` |
| `LISTAR_COMERCIOS_ACTIVOS` | `Delivery/Comercios/listarActivos` | Implementada |
| `BUSCAR_COMERCIO` | `Delivery/Comercios/buscarPorNombre` | Implementada |
| `MI_ESTADO_REPARTIDOR` | `Delivery/Repartidores/miEstado` | Implementada; solo estado operativo |
| `ACTUALIZAR_DISPONIBILIDAD_REPARTIDOR` | `Delivery/Repartidores/actualizarDisponibilidad` | Implementada |
| `LISTAR_MIS_DIRECCIONES` | `Delivery/Direcciones/listarMias` | Implementada |
| `AGREGAR_DIRECCION` | `Delivery/Direcciones/agregar` | Implementada |

Todas tienen esquema Zod estricto en `src/dtos/actions.ts`. El `email` del
cliente viene del access token (`claims.email`) y se propaga en `UserContext`;
no se consulta ni se copia la colección `usuarios` de `auth-service`. El acceso
a Mongo pasa por `DeliveryRepository` (`src/database/DeliveryRepository.ts`),
que escribe `schemaVersion=2` y `updated_at` en cada documento.

T-015 cerrado: `auth-service/db/migrations/013_delivery_actions.sql` siembra los
15 descriptores `Delivery/<Clase>/<metodo>` y su matriz de perfiles. Tras aplicar
la DML se recargó `cache-service` con `ReloadPermissions` y se verificó por gRPC
real que cada action devuelve `reason=OK` con su descriptor (perfiles sin
permiso → `FORBIDDEN`; action inexistente → `UNKNOWN_ACTION`). El catálogo pasó
de `44/122` a `59/179`; la desviación frente al `45/131` original de la spec se
debe a que la DML cubre las 14 actions de dominio añadidas después de Q1.

Ampliación para el DW: `014_delivery_calificar.sql` añade `CALIFICAR_PEDIDO` para
`ClienteDelivery` y `Superusuario`, y corrige la descripción de
`ASIGNAR_REPARTIDOR` (ya no pasa el pedido a `EN_CURSO`). El catálogo objetivo es
`60/181`. La DML está en el repo pero pendiente de ejecución y de un nuevo
`ReloadPermissions`; hasta entonces la action respondería `UNKNOWN_ACTION`.

Contrato HTTP propio: `POST /execute` con `{"action":"...","params":{...}}`
devuelve `{"ok":true,"data":...}` o `application/problem+json` con `status`,
`code` e `instance` (`x-request-id`). El pipeline corre en orden estricto:
verificación JWT → autorización en `cache-service` → validación Zod → BO por
reflexión. Ni subsistema, clase, método ni identidad del usuario se toman del
cuerpo. Mapa de errores: sin token/`REVOKED` → `401`, `FORBIDDEN`/
`UNKNOWN_ACTION` → `403`, validación → `400`, caché caído → `503`, error
interno → `500` sin filtrar detalles.

## Gateway y RPC `Execute`

`proto/delivery.proto` es propiedad de `api-delivery`; el gateway guarda una copia
byte-idéntica (sincronizada con `pnpm run proto:sync`). Nginx publica
`POST /api/delivery/execute` y lo envía al traductor, que llama a
`DeliveryService.Execute` en `:50054`. El handler gRPC delega en el mismo
`POST /execute` mediante `app.inject()`: JWT, RBAC, validación, BO y serialización
de decimales son idénticos en ambos transportes. El prefijo `/api/delivery/`
también proxea al HTTP del servicio (`healthz`/`readyz`). El gateway no valida
JWT ni RBAC: propaga `authorization`, `x-request-id` e `idempotency-key` en
metadata. Todavía no hay WebSocket, auditoría ni `Idempotency-Key` propio (Q7).

## Humo real

**Ejecutado** el 2026-11-26 contra entornos de desarrollo: `auth-service`
(`:3001`/`:50051`), `cache-service` (`:3004`/`:50052`) y `api-delivery`
(`:3003`) arrancados con sus `.env`. `cache-service` cargó el RBAC real desde
Neon dev (`actionCount=59`, `permissionCount=179`). La BD usada por
`api-delivery` fue la de desarrollo (`MONGO_DB_NAME=ViceGo`) y la única action
ejecutada es de solo lectura.

Resultado observado:

- `GET /healthz` → `200 {"status":"ok"}`; `GET /readyz` → `200
  {"status":"ready"}`.
- `POST /login` en `auth-service` con el usuario de seed de desarrollo →
  `200`; JWT real con `kid=auth-1`, `iss=viceRides-auth`, `aud=viceRides` y
  perfiles `[11,12,13,14,68,70,71,73,74]` (incluye `ClienteDelivery=68`).
- `POST /execute` con `GET_DELIVERY_CONTEXT` → `200 {"ok":true,"data":
  {"userId":...,"perfiles":[...],"requestId":...}}`.
- Sin token → `401 Unauthorized`; con una action inexistente → `403
  Forbidden`.
- El `node_modules` del gateway tenía symlinks convertidos en archivos `.lnk`
  de Windows; se reinstaló desde la tienda de pnpm y el traductor arranca.
- Humo posterior con el traductor real: `POST /execute` con
  `x-gateway-service: delivery` → `200`, mismo cuerpo que la llamada directa y
  `x-request-id` propagado. Detalle y reproducción en `bitacora.md`.

Reproducción:

```bash
TOKEN=$(curl -fsS -X POST http://127.0.0.1:3001/login \
  -H 'content-type: application/json' \
  -d '{"identifier":"<usuario-seed>","password":"<password-seed>"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).data.accessToken')
curl -i http://127.0.0.1:3003/healthz
curl -i http://127.0.0.1:3003/readyz
curl -i -X POST http://127.0.0.1:3003/execute \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"action":"GET_DELIVERY_CONTEXT","params":{}}'
```

Con el traductor en marcha (`pnpm --dir gateway run dev`), la misma acción por
gRPC detrás de Nginx equivale a:

```bash
curl -i -X POST http://127.0.0.1:3000/execute \
  -H 'content-type: application/json' \
  -H 'x-gateway-service: delivery' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"action":"GET_DELIVERY_CONTEXT","params":{}}'
```

`pnpm run test:integration` corre contra `db_delivery_test` (BD `*_test`
distinta de la principal) cuando se define `MONGODB_TEST_URI`, y se omite con
aviso explícito si falta.

## Estado de la DoD (checklist `agent.md` §8)

- [x] AC-001, AC-002, AC-005…AC-012 y AC-017: con prueba y en verde (unitarias
  y de contrato; `proto:sync` verificado en T-004).
- [x] AC-003: conexión, validadores `$jsonSchema`, índices y `schema_meta`
  (`schemaVersion = 2`) verificados contra MongoDB Atlas de desarrollo
  (`ping ok=1`, 5 colecciones); arranque cubierto con dobles.
- [x] AC-004: JWKS caído y fail-fast verificados con dobles; conexión a MongoDB
  verificada contra la BD real de desarrollo.
- [x] AC-013: `013_delivery_actions.sql` escrita y aplicada en Neon de
  desarrollo; catálogo `44/122` → `59/179`, 15 descriptores `Delivery` y caché
  recargada (`actionCount=59`, `permissionCount=179`). Verificado por gRPC real:
  `reason=OK` y descriptor correcto; sin permiso → `FORBIDDEN`, action inexistente
  → `UNKNOWN_ACTION`. Desviación documentada: la spec preveía `45/131` para una
  sola action; la instrucción de continuar T-015 amplió la DML a las 15 actions.
- [ ] Ampliación DW de AC-013: `014_delivery_calificar.sql` preparada para
  `60/181`; pendiente de aplicar en Neon de desarrollo y de recargar
  `cache-service`. Sin ese paso, `CALIFICAR_PEDIDO` responde `UNKNOWN_ACTION`.
- [x] AC-014: contrato v2 aplicado en los documentos (`schemaVersion`,
  `updated_at`, enums de estado y `email` como clave natural) y versado en
  `db/schema.mongodb.dbml`. Los importes son `Decimal128` (HTTP como cadena),
  con backfill en `ViceGo` y 98/13/11 pruebas unitarias, de contrato y de
  integración en verde. La desviación camelCase sigue en el backlog.
- [x] AC-015: secuencia HTTP → canales gRPC → MongoDB verificada con dobles en
  `index.test.ts`; `client.close()` cubierto en `database.test.ts`.
- [x] AC-016: `pnpm run test:integration` con arnés condicionado por
  `MONGODB_TEST_URI`. Sin la variable se omite con aviso (6/6 de la guarda,
  5 pruebas omitidas); con una BD `*_test` distinta de la principal se ejecutaron
  11/11 contra `db_delivery_test`: `schema_meta` v2, BOs con `updated_at` y baja
  lógica, `/healthz`, `/readyz`, `POST /execute` con JWT y RBAC gRPC reales,
  `401` sin token y `403` para action desconocida. Limpieza acotada a las
  fixtures; nunca se usó `MONGO_URI`, producción ni el DW.
- [x] Lint, formato y `tsc --noEmit` sin advertencias.
- [x] *Constitution Check* del plan (§6) confirmado: sin DDL en Neon (solo la
  DML RBAC autorizada en desarrollo), sin estado RBAC en `api-delivery`. Se añade
  `delivery.proto` propio (dueño `api-delivery`, copia de solo lectura en el
  gateway); no se tocan los contratos ajenos. Docker diferido como excepción
  documentada.
- [x] *Impacto en DW* del plan (§7) documentado: ninguno en `020`;
  `schema_meta` es metadata técnica y no se extrae; `updatedAt` queda como
  convención de marca de agua para `021+`.
- [x] Cada `action` nueva tiene esquema Zod, método en su BO, prueba y su fila
  real en `metodo`, sembrada por T-015 y verificada por gRPC.
- [x] No hay `queries.yaml`: la validación del Art. 6.5 no aplica (sin SQL).
- [x] Pruebas de contrato gRPC en verde; no se tocan los `.proto` ajenos.
- [x] Migraciones: `013_delivery_actions.sql` aplicada en Neon de desarrollo
  (solo DML, idempotente); sin migraciones en producción ni en el DW.
- [ ] Imagen Docker: diferida por decisión del responsable (plan §6).
- [x] `/healthz` y `/readyz` implementados, probados con dobles, verificados
  contra BD real en T-016 y contra los tres servicios en marcha en el humo real.
- [x] Humo real ejecutado: JWKS y token de `auth-service`, RBAC `59/179` de
  `cache-service` y Mongo de desarrollo; `200/200/200`, `401` sin token y `403`
  para action desconocida. Sin producción, sin DW y sin acción de escritura.
- [x] `.env.example` y la documentación de `actions` están actualizados.

## Deuda técnica y pendiente para el cierre total

La BD está conectada y limpia, y el dominio ya está implementado:
`DeliveryRepository` cubre las cuatro colecciones de negocio y hay BOs, DTOs y
actions para pedidos, comercios, repartidores y direcciones (85 unitarias y 12
de contrato en verde; consulta real de solo lectura verificada contra Atlas).
T-016 añade 6 pruebas de la guarda y 5 de integración real en `db_delivery_test`
(11/11); el humo real con los tres servicios en marcha también está en verde.
Para el cierre total faltan:

1. **Infraestructura del esquema:** los validadores `$jsonSchema` y los índices
   hoy viven solo en Atlas; hay que llevarlos a código versionado o crear un
   runner (`db/migrations/` está vacío; `ensureIndexes` solo hace el upsert de
   `schema_meta`). Conviene renombrarlo a `ensureSchemaMeta` para no sugerir que
   crea índices de negocio.
2. **Nombres de fecha:** decidir la convención camelCase (`createdAt`/`updatedAt`)
   frente al `created_at`/`updated_at` real de las colecciones de negocio. Los
   montos ya son `Decimal128`; falta únicamente que un rol con `collMod` aplique
   los validadores `$jsonSchema` versionados en `scripts/migrate-decimal128.mjs`
   (el usuario de desarrollo solo pudo ejecutar el backfill). Se decidió conservar
   el validador actual: ya admite los campos nuevos y los datos son compatibles;
   el endurecimiento de `properties` queda para un usuario con `collMod`.
3. **Gateway:** resuelto. `delivery.proto`, RPC `Execute`, traductor HTTP→gRPC y
   la ruta `/api/delivery/execute` están implementados y verificados con humo
   real sin Nginx. Queda ejecutar la suite de integración del gateway cuando
   haya Docker/Nginx disponible (en este entorno el daemon no es accesible).
4. **Transversales:** auditoría, `Idempotency-Key` para creación de pedidos,
   eventos/outbox, leases de repartidor con expiración/TTL, métricas/trazas,
   Docker y CI. `AuthClient.getUserContext` sigue sin cablear, pero ya no es
   necesario para el `email` (viene en el JWT): solo se usaría si se necesita
   un dato vigente de `auth-service`.
5. **Specs locales:** `specs/` está ignorada por git y en parte describe
   `schemaVersion = 1` y “sin BD”: reflejar el contrato v2 en
   `db/schema.mongodb.dbml`, README y bitácora, que sí se versionan.
