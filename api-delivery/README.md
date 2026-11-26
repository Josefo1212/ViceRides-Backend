# api-delivery — base del microservicio de Delivery (spec 020)

Estado: Fase 4 implementada **sin MongoDB Atlas de desarrollo**. El código, las
pruebas unitarias y las de contrato están en verde. Los criterios que necesitan
BD real o la DML de `auth-service` permanecen `[BD-PENDIENTE]` y **no se dan por
superados**. No se ha aplicado ninguna migración ni se ha conectado a Atlas.

## Arranque

Requisitos: Node >= 22, pnpm 12.21.0, `auth-service` (JWKS/gRPC en `:50051`) y
`cache-service` (gRPC en `:50052`). El arranque real necesita además un cluster
MongoDB Atlas de **desarrollo**; hasta que exista, `loadConfig`/`startServer`
fallan rápido sin escuchar (Q2).

```bash
cd api-delivery
pnpm install
cp .env.example .env          # rellenar MONGODB_URI, JWT_ISSUER y JWT_AUDIENCE
pnpm run typecheck
pnpm test
pnpm run test:contract
pnpm run build
pnpm run dev                  # solo cuando la BD y los gRPC estén disponibles
pnpm run proto:sync           # copias de solo lectura; no editar los .proto aquí
```

Orden de arranque: configuración → MongoDB (`connect`/`ping`/índices de
`schema_meta` con `schemaVersion = 1`) → JWKS por gRPC → `JwtVerifier` →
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
| `MONGODB_URI` | **sí** | — | cadena `mongodb://` o `mongodb+srv://` de desarrollo |
| `MONGODB_DB` | no | `db_delivery` | base propia del servicio |
| `MONGODB_TIMEOUT_MS` / `MONGODB_MAX_POOL_SIZE` | no | `5000` / `10` | pool pequeño |
| `MONGODB_TEST_URI` | no | — | solo integración (Q3): sin ella se omite con aviso; nunca producción ni DW |

La configuración inválida nombra la variable afectada sin imprimir su valor.

## Actions

| Action | Destino | Esquema | Acceso | Estado |
|---|---|---|---|---|
| `GET_DELIVERY_CONTEXT` | `Delivery/Contexto/miContexto` | `z.strictObject({})` en `src/dtos/actions.ts` | 9 perfiles aprobados en Q1 | Implementada; autorización real pendiente de la DML T-015 |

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

**No ejecutado**: no hay cluster MongoDB Atlas de desarrollo ni JWKS disponible
en este entorno; arrancar el servicio provocaría un fallo rápido esperado. Con
la BD y los gRPC levantados, ejecutar:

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
- [ ] AC-003 `[BD-PENDIENTE]`: conexión, índices y `schema_meta` con MongoDB
  real; verificado solo con dobles.
- [ ] AC-004: JWKS caído y fail-fast verificados; la parte de MongoDB sigue
  `[BD-PENDIENTE]`.
- [ ] AC-013 `[PENDIENTE T-015]`: la DML `013_delivery_actions.sql` está
  pausada por decisión del responsable; sin recarga, la `action` devuelve
  `UNKNOWN_ACTION` → `403`.
- [ ] AC-014 `[BD-PENDIENTE]`: documento de dominio con `estado`, `createdAt`,
  `updatedAt`, `schemaVersion` y `email`; `Decimal128` para montos.
- [ ] AC-015: cierre HTTP y gRPC verificado; el cierre del cliente de MongoDB
  queda `[BD-PENDIENTE]`.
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

## Pendiente para el cierre total

1. T-015: DML RBAC aprobada (44/122 → 45/131) y recarga del caché; hoy solo
   está documentada, sin archivo SQL creado.
2. T-016: arnés de integración condicionado; sin `MONGODB_TEST_URI` debe omitirse
   con aviso y sin marcar AC como superada.
3. Humo manual real contra `127.0.0.1:3003` y verificación de los AC
   `[BD-PENDIENTE]` listados arriba.
