# api-delivery — base del microservicio de Delivery (spec 020)

Estado: Fase 4 implementada y **conectada a MongoDB Atlas de desarrollo** para
inspección y migración controlada del dominio de delivery. El código, las pruebas
unitarias y las de contrato están en verde. Los AC vinculados a MongoDB
(AC-003/004/014/015) se dan por superados; siguen pendientes la DML T-015, el
arnés T-016 y el humo HTTP con JWKS/gRPC reales, detallados al final.

No se ha aplicado ninguna migración en Neon ni en el DW; el cambio de esquema
en MongoDB de desarrollo queda registrado en `bitacora.md`. No se conectó a
producción.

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
| `LOG_LEVEL` | no | `info` | nivel de pino |
| `AUTH_GRPC_ADDRESS` / `AUTH_GRPC_TIMEOUT_MS` | no | `127.0.0.1:50051` / `2000` | JWKS por gRPC |
| `CACHE_GRPC_ADDRESS` / `CACHE_GRPC_TIMEOUT_MS` | no | `127.0.0.1:50052` / `2000` | resolución RBAC por gRPC |
| `JWT_ISSUER` / `JWT_AUDIENCE` | **sí** | — | verificación local del access token |
| `MONGO_URI` | **sí** | — | cadena `mongodb://` o `mongodb+srv://` de desarrollo |
| `MONGO_DB_NAME` | no | `db_delivery` | base propia del servicio |
| `MONGODB_TIMEOUT_MS` / `MONGODB_MAX_POOL_SIZE` | no | `5000` / `10` | pool pequeño |
| `MONGODB_TEST_URI` | no | — | solo integración (Q3): sin ella se omite con aviso; nunca producción ni DW |

La configuración inválida nombra la variable afectada sin imprimir su valor.

## Actions

| Action | Destino | Estado |
|---|---|---|
| `GET_DELIVERY_CONTEXT` | `Delivery/Contexto/miContexto` | Implementada; autorización pendiente de T-015 |
| `CREAR_PEDIDO` | `Delivery/Pedidos/crear` | Implementada; autorización pendiente de T-015 |
| `OBTENER_PEDIDO` | `Delivery/Pedidos/obtener` | Implementada; solo el dueño del pedido |
| `LISTAR_MIS_PEDIDOS` | `Delivery/Pedidos/listarMios` | Implementada |
| `LISTAR_PEDIDOS_POR_COMERCIO` | `Delivery/Pedidos/listarPorComercio` | Implementada |
| `LISTAR_PEDIDOS_POR_ESTADO` | `Delivery/Pedidos/listarPorEstado` | Implementada |
| `CAMBIAR_ESTADO_PEDIDO` | `Delivery/Pedidos/cambiarEstado` | Implementada; exige `cancelado_por` al cancelar |
| `ASIGNAR_REPARTIDOR` | `Delivery/Pedidos/asignarRepartidor` | Implementada; por defecto el `email` del JWT |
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

Para autorizar estas actions hace falta ampliar la DML T-015 con los 15
descriptores `Delivery/<Clase>/<metodo>` y recargar el caché; sin eso,
`cache-service` devuelve `UNKNOWN_ACTION` → `403`.

Contrato HTTP propio: `POST /execute` con `{"action":"...","params":{...}}`
devuelve `{"ok":true,"data":...}` o `application/problem+json` con `status`,
`code` e `instance` (`x-request-id`). El pipeline corre en orden estricto:
verificación JWT → autorización en `cache-service` → validación Zod → BO por
reflexión. Ni subsistema, clase, método ni identidad del usuario se toman del
cuerpo. Mapa de errores: sin token/`REVOKED` → `401`, `FORBIDDEN`/
`UNKNOWN_ACTION` → `403`, validación → `400`, caché caído → `503`, error
interno → `500` sin filtrar detalles.

## Limitaciones del gateway

El gateway no se modifica en esta spec (Q6): `/api/delivery/execute` sigue
respondiendo `503`. La URL operativa es directa:
`http://127.0.0.1:3003/execute`. Tampoco hay WebSocket, auditoría ni
`Idempotency-Key` en `020` (Q7).

## Humo manual

**Parcial**: la BD de desarrollo sí está accesible y fue migrada (ver
`bitacora.md`); el humo HTTP completo **no ejecutado** porque faltan JWKS y los
gRPC de `auth-service`/`cache-service`. Con esos servicios levantados, ejecutar:

```bash
curl -i http://127.0.0.1:3003/healthz
curl -i http://127.0.0.1:3003/readyz
curl -i -X POST http://127.0.0.1:3003/execute \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer <access-token>' \
  -d '{"action":"GET_DELIVERY_CONTEXT","params":{}}'
```

Esperado: `/healthz` → `200 {"status":"ok"}`; `/readyz` → `200
{"status":"ready"}`; `/execute` → `200 {"ok":true,"data":{"userId":...,
"perfiles":...,"requestId":...}}`. Sin token → `401`; con el caché caído →
`503`; con `MONGODB_TEST_URI` definida, `pnpm run test:integration` debe correr
solo contra la BD de desarrollo (T-016 aún no implementada).

## Estado de la DoD (checklist `agent.md` §8)

- [x] AC-001, AC-002, AC-005…AC-012 y AC-017: con prueba y en verde (unitarias
  y de contrato; `proto:sync` verificado en T-004).
- [x] AC-003: conexión, validadores `$jsonSchema`, índices y `schema_meta`
  (`schemaVersion = 2`) verificados contra MongoDB Atlas de desarrollo
  (`ping ok=1`, 5 colecciones); arranque cubierto con dobles.
- [x] AC-004: JWKS caído y fail-fast verificados con dobles; conexión a MongoDB
  verificada contra la BD real de desarrollo.
- [ ] AC-013 `[PENDIENTE T-015]`: la DML `013_delivery_actions.sql` está
  pausada por decisión del responsable; sin recarga, la `action` devuelve
  `UNKNOWN_ACTION` → `403`.
- [x] AC-014: contrato v2 aplicado en los documentos (`schemaVersion`,
  `updated_at`, enums de estado y `email` como clave natural) y versado en
  `db/schema.mongodb.dbml`. Desviaciones (camelCase y `Decimal128`) registradas
  en el backlog al final.
- [x] AC-015: secuencia HTTP → canales gRPC → MongoDB verificada con dobles en
  `index.test.ts`; `client.close()` cubierto en `database.test.ts`.
- [ ] AC-016 `[BD-PENDIENTE]`: `pnpm run test:integration` y el arnés
  condicionado por `MONGODB_TEST_URI` (T-016) no implementados.
- [x] Lint, formato y `tsc --noEmit` sin advertencias.
- [x] *Constitution Check* del plan (§6) confirmado: sin Neon, sin estado RBAC
  en RAM, sin `.proto` nuevos; Docker diferido como excepción documentada.
- [x] *Impacto en DW* del plan (§7) documentado: ninguno en `020`;
  `schema_meta` es metadata técnica y no se extrae; `updatedAt` queda como
  convención de marca de agua para `021+`.
- [x] Cada `action` nueva tiene esquema Zod, método en su BO y prueba; la fila
  real en `metodo` depende de T-015 (pendiente).
- [x] No hay `queries.yaml`: la validación del Art. 6.5 no aplica (sin SQL).
- [x] Pruebas de contrato gRPC en verde; no se tocan los `.proto` ajenos.
- [ ] Migraciones: no se ha aplicado ninguna migración; la DML T-015 no se ha
  escrito ni ejecutado.
- [ ] Imagen Docker: diferida por decisión del responsable (plan §6).
- [x] `/healthz` y `/readyz` implementados y probados con dobles; con BD real
  queda `[BD-PENDIENTE]`.
- [x] `.env.example` y la documentación de `actions` están actualizados.

## Deuda técnica y pendiente para el cierre total

La BD está conectada y limpia, y el dominio ya está implementado:
`DeliveryRepository` cubre las cuatro colecciones de negocio y hay BOs, DTOs y
actions para pedidos, comercios, repartidores y direcciones (85 unitarias y 12
de contrato en verde; consulta real de solo lectura verificada contra Atlas).
Para el cierre total faltan:

1. **Infraestructura del esquema:** los validadores `$jsonSchema` y los índices
   hoy viven solo en Atlas; hay que llevarlos a código versionado o crear un
   runner (`db/migrations/` está vacío; `ensureIndexes` solo hace el upsert de
   `schema_meta`). Conviene renombrarlo a `ensureSchemaMeta` para no sugerir que
   crea índices de negocio.
2. **Tipos de dinero y nombres:** migrar montos de `double` a `Decimal128` y
   decidir la convención camelCase (`createdAt`/`updatedAt`) frente al
   `created_at`/`updated_at` real de las colecciones de negocio.
3. **T-015:** DML RBAC aprobada (44/122 → 45/131) y recarga del caché; hoy solo
   está documentada, sin archivo SQL creado, y la action devuelve `403`.
4. **T-016:** arnés `test/integration/` condicionado por `MONGODB_TEST_URI`;
   sin ella debe omitirse con aviso. Hoy el directorio no existe.
5. **Humo real:** levantar `auth-service`/`cache-service` (JWKS y gRPC) y
   verificar `/healthz`, `/readyz` y `POST /execute` en `127.0.0.1:3003`.
6. **Gateway:** hoy `/api/delivery/` devuelve `503`; faltan `delivery.proto`,
   RPC `Execute`, traductor HTTP→gRPC y la ruta.
7. **Transversales:** auditoría, `Idempotency-Key` para creación de pedidos,
   eventos/outbox, leases de repartidor con expiración/TTL, métricas/trazas,
   Docker y CI. `AuthClient.getUserContext` sigue sin cablear, pero ya no es
   necesario para el `email` (viene en el JWT): solo se usaría si se necesita
   un dato vigente de `auth-service`.
8. **Specs locales:** `specs/` está ignorada por git y en parte describe
   `schemaVersion = 1` y “sin BD”: reflejar el contrato v2 en
   `db/schema.mongodb.dbml`, README y bitácora, que sí se versionan.
