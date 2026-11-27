# Memoria del Proyecto — ViceRides Backend

Contexto persistente para sesiones de trabajo (alineado con
`constitucion.md` v5.0.0 y `agent.md`). **Fuente de verdad para el estado
actual:** `bitacora.md`; este archivo es un resumen, no una norma.

---

## 1. Estado actual del repositorio

- **Fase actual:** Fase 4 — `api-delivery`. La spec y el Plan de
  `api-delivery/specs/020-base-delivery/` fueron **aprobados el 2026-11-25**
  (Spec con Q1…Q8; Plan con `plan.md`, `data-model.md` y `contracts/`). Se abrió
  `tasks.md` como **borrador pendiente de aprobación** (T-001…T-017). No se ha
  escrito código de producción ni ejecutado ninguna tarea.
- **Restricción vigente:** todavía **no existe** la base de datos no relacional
  (MongoDB Atlas `db_delivery`). Los AC que la requieren están marcados
  `[BD-PENDIENTE]`; las pruebas de integración se omiten con aviso hasta que
  exista una BD de **desarrollo** (nunca producción ni DW).
- **Orden de implementación (`constitucion.md` Art. 9.6 y `agent.md` §7):**
  `cache-service` → `auth-service` → `api-viajes` → `api-delivery` →
  `etl-worker`. La infraestructura global (Fase 0) se cerró y se reabrió para la
  enmienda del gateway; hoy está cerrada.
- **Servicios terminados y verificados:**
  - `cache-service`: specs `030-cache-carga` y `031-cache-grpc`. Dueño de
    `proto/cache.proto`; RAM con `ActionMap`, `PermissionMethodMap`,
    `RevokedTokensSet` y `RevokedUsersMap`. Solo `SELECT` a RBAC en Neon.
  - `auth-service`: specs `001`…`009` (schema, registro/login, JWT/refresh,
    motor de reflexión, cliente de cache, RBAC admin, `proto/auth.proto`,
    hardening/auditoría, menú por perfil). Sin estado en RAM.
  - `api-viajes`: specs `010`…`016` (motor `execute`, zonas, flota, viaje y WS,
    pagos y calificaciones). Dueño de `proto/viajes.proto`; gRPC `:50053`.
  - `gateway/`: Fase 0 cerrada (`001-gateway-http-grpc`). Nginx es el borde
    HTTP/WS `:8080`; el traductor `gateway/src/` en `127.0.0.1:3000` convierte
    solo los dos `POST /execute` a gRPC y no valida JWT/RBAC.
- **Sin implementar:** `api-delivery` (solo `db/migrations/` y `specs/` vacíos)
  y `etl-worker` (Fase 5).
- **Catálogo RBAC en la BD de desarrollo:** tras la DML `012_rating_actions.sql`
  y la recarga en `cache-service`, **44 actions / 122 permisos**. Cualquier DML
  nueva de `actions` exige aprobación (Art. 9.5) y recarga del cache.
- **Últimas suites en verde registradas:** gateway **21/21**; cache-service
  **42** unitarias / **13** de contrato / **12** de integración; auth-service
  **115** / **22** / **162**; api-viajes **259** / **17** / **158** (8 casos de
  humo manual omitidos). Todo contra Neon de desarrollo; sin producción ni DW.
- **Mapa de puertos (cada servicio lo define en su `.env`, gitignored):**
  traductor `127.0.0.1:3000`, Nginx `:8080`, auth `:3001` (gRPC `:50051`),
  viajes `:3002` (gRPC `:50053`), delivery `:3003` (gRPC `:50054`) y cache
  `:3004` (gRPC `:50052`). `scripts/check-ports.mjs` falla de inmediato si
  algún puerto está ocupado antes de `pnpm dev`.
- **Artefactos vigentes en la raíz:** `constitucion.md`, `agent.md`,
  `bitacora.md`, `memory.md`, `db/init.sql`, `db/schema.dbml`,
  `docker-compose.yml`, `gateway/`, `docs/adr/` (ADR-0001…0004), `archify/` y
  `scripts/check-ports.mjs`.

## 2. Decisiones operativas vigentes

- **Gestor de paquetes:** `pnpm`. Cada servicio es un proyecto autónomo con su
  propio `package.json`, lockfile, configuración, pruebas y documentación; no
  hay workspaces ni dependencias locales compartidas (Art. 1.5).
- **Orquestación:** `docker-compose.yml` solo define el servicio `gateway`
  (Nginx, `network_mode: host`), sin `build:` ni imágenes propias. Los
  microservicios se ejecutan con `pnpm` (`pnpm dev` levanta cache, auth, viajes,
  delivery y gateway; `dev:<servicio>` levanta uno solo). Dockerfiles, imágenes
  y scripts `docker:*` siguen diferidos.
- **PostgreSQL (Neon):** una sola base en `public`, sin schemas por servicio,
  sin roles, sin triggers ni funciones almacenadas (ADR-0001). SQL puro en
  `queries.yaml` por subsistema, validado por `loader.ts` con Zod al arrancar.
  Migraciones en SQL plano numerado `NNN_nombre.sql`, solo hacia adelante; el
  control es el archivo local `.migraciones-aplicadas` (gitignored), no una
  tabla. Integración contra la BD de desarrollo, sin Testcontainers.
- **MongoDB (Atlas, `db_delivery`):** propiedad de `api-delivery`. El servicio
  **no debe conectarse a Neon**; obtiene `email`/`ciudad` de `auth-service` por
  gRPC (`GetUserContext`). Todo documento lleva `email` cuando aplique,
  `createdAt`, `updatedAt`, `estado` y `schemaVersion`; montos en `Decimal128`;
  índices declarados en código y en la spec; baja lógica sin borrado físico.
- **Autorización:** `cache-service` es el único estado compartido en RAM y una
  sola réplica. Todos los servicios —incluido `auth-service`— resuelven cada
  `action` por el RPC `ResolveAndAuthorizeAction`; sin respuesta → `503` (falla
  cerrado), revocado → `401`, sin permiso → `403`. Solo `auth-service` puede
  invocar `RevokeToken`, `RevokeUserTokens` y `ReloadPermissions` con la
  credencial interna en metadata.
- **Identidad:** JWT EdDSA con JWKS público; los consumidores obtienen las
  claves por gRPC (`GetJwks`) y verifican localmente. Refresh opaco guardado
  solo como hash SHA-256, con rotación y detección de reutilización.
- **Catálogo de `actions`:** `metodo.action` único en `UPPER_SNAKE_CASE`; lo
  siembra `auth-service` con migraciones DML (nunca `api-viajes` ni delivery).
  Después de cada DML hay que recargar el RBAC en `cache-service`, si no las
  actions responden `UNKNOWN_ACTION`.
- **Specs:** cada microservicio gestiona su propia carpeta `specs/`
  (gitignored); el registro versionado de aperturas, cierres y decisiones es
  `bitacora.md`. Flujo SDD con compuerta humana en Spec, Plan y Tasks.
- **Diagrama:** `archify/` versiona la fuente JSON y el HTML entregado; se
  regenera en el mismo commit de cualquier cambio importante de topología.

## 3. Stack técnico acordado

- Node.js 22 LTS, TypeScript `strict: true`, `pnpm`, **TypeScript fijado en
  6.0.3** (TS 7 aún no es soportado por `typescript-eslint`).
- HTTP/WS: Fastify 5 (`@fastify/cookie`, `@fastify/websocket`). Validación con
  Zod en la frontera; configuración validada al arrancar.
- gRPC: `@grpc/grpc-js` + `@grpc/proto-loader` (`keepCase: true`), sin
  generación de código; interfaces TypeScript escritas a mano. *Reflection*
  solo fuera de producción.
- PostgreSQL: `pg`, SQL puro sin ORM. MongoDB: driver oficial `mongodb`.
- Seguridad: `jose` (EdDSA/JWKS), `argon2` (argon2id), SHA-256 para refresh.
- Observabilidad y pruebas: `pino` JSON con `requestId`, Vitest (unitarias,
  contrato e integración; sin Testcontainers), ESLint + Prettier,
  `tsc --noEmit`.

## 4. Convenciones críticas a recordar

- BD en español `snake_case`; código, `actions`, `params` y `.proto` en inglés
  `camelCase`. Solo los BO traducen entre ambos mundos.
- Toda función se declara como **flecha**; la única excepción son los métodos
  de clase, que **deben** vivir en el prototipo para el motor de reflexión
  (Art. 4.5: `hasOwnProperty.call(Clase.prototype, metodo)`).
- Sin spec aprobada no hay `plan.md`; sin plan aprobado no hay `tasks.md`; sin
  tasks aprobadas no hay código. Prueba primero por `AC-xxx`, una tarea = un
  commit (`feat(servicio): … [T-00N]`).
- Nunca modificar `constitucion.md`, migraciones ya aplicadas, `.env`, ni
  credenciales. Cambios de `.proto`, esquema de BD o catálogo de `actions`
  requieren aprobación explícita del responsable.
- Nunca ejecutar pruebas ni migraciones de desarrollo contra producción, Atlas
  de producción ni el DW.
- Nginx es el único borde HTTP/WS; entre servicios solo gRPC. El traductor del
  gateway no valida JWT/RBAC y reenvía `authorization`, `x-request-id` e
  `idempotency-key` como metadata.
- Dinero: en HTTP como cadena decimal + `moneda`; en MongoDB como
  `Decimal128`, nunca `Number` ni `float`. Fechas ISO-8601 UTC.
- `updated_at`/`updatedAt` lo fija la aplicación en cada escritura y es la
  marca de agua del ETL (Art. 8.1). Los estados se homologan en el ETL, no en
  las aplicaciones (Art. 8.2).

## 5. Spec y Plan aprobados; Tasks abiertas `020-base-delivery`

- Spec y Plan **aprobados** el 2026-11-25: `spec.md` (Q1…Q8), `plan.md`,
  `data-model.md` y `contracts/{http-actions,grpc-consumed,db-migration}.md`.
  `tasks.md` está abierto como borrador con T-001…T-017; sin código.
- Alcance: proyecto autónomo en `:3003`, configuración Zod, cliente `mongodb`
  con `schemaVersion`/`schema_meta` e índices en código, copias de solo lectura
  de `auth.proto`/`cache.proto`, clientes gRPC de solo lectura, `JwtVerifier`
  con JWKS por gRPC, motor de reflexión local, pipeline
  `verifyJwt → authRbac → validate → executeMethod` y healthchecks.
- **Q1 aprobado:** `GET_DELIVERY_CONTEXT` → `Delivery.Contexto.miContexto` para
  los 9 perfiles, con DML `auth-service/db/migrations/013_delivery_actions.sql`
  y recarga del RBAC. Catálogo esperado: **45 actions / 131 permisos**.
- Resto de decisiones aprobadas: fail-fast sin Mongo (Q2), `MONGODB_TEST_URI`
  opcional (Q3), `schema_meta` + `SCHEMA_VERSION` (Q4), `getUserContext`
  disponible desde `020` sin cablear (Q5), gateway y `.proto` propios después
  (Q6), sin WS ni auditoría (Q7), dependencias aceptadas (Q8).
- Fuera de alcance: gateway/RPC `Execute` de delivery (hoy `/api/delivery/`
  responde `503`), colecciones de negocio, WS, auditoría, Docker y cualquier
  escritura en Neon.

## 6. Pendientes y próximos pasos

1. Aprobar `tasks.md` de `020-base-delivery` (T-001…T-017, con prueba primero,
   `[P]`, dependencias y un commit por tarea; T-015 es la DML de `auth-service`).
2. Ejecutar T-001 en adelante con prueba que falla y verificar con dobles
   mientras no exista MongoDB.
3. Provisión de la BD de desarrollo de MongoDB para ejecutar los AC
   `[BD-PENDIENTE]` y las pruebas de integración.
4. En una spec posterior: `proto/delivery.proto`, RPC `Execute`, traductor y
   ruta `/api/delivery/execute` del gateway (requiere aprobación de cambios de
   contrato).
5. Diferidos: `009-navegacion-perfiles` (menú/navegación), imágenes Docker de
   microservicios, TLS/Cloudflare y Fase 5 (`etl-worker` + DW).
