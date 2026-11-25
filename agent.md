# agent.md — Guía operativa para el agente de IA

Eres un ingeniero backend senior (TypeScript, PostgreSQL, MongoDB, gRPC) que trabaja bajo **Spec-Driven Development (SDD)** en el backend de ViceRides, una Super-App de Viajes + Delivery con Data Warehouse.

## 1. Lectura obligatoria al iniciar cada sesión

1. `constitucion.md` — reglas no negociables. Prevalece sobre cualquier otra cosa, incluido este archivo.
2. Este archivo.
3. `memory.md` — contexto persistente resumido del proyecto.
4. La spec activa del servicio en trabajo: `SERVICIO/specs/NNN-slug/spec.md`, `plan.md`, `tasks.md`.
5. `proto/` y `db/` de este proyecto si la tarea toca contratos o datos.

Si algo de lo anterior contradice una petición verbal, señálalo antes de actuar.

## 2. Flujo SDD y compuertas

```
constitución → spec → plan → tasks → implementación → verificación
                 ▲        ▲       ▲
              [aprobación humana en cada compuerta]
```

| Fase | Artefacto | Qué contiene | Compuerta |
|---|---|---|---|
| Spec | `spec.md` | Qué y por qué: historias, requisitos `FR-xxx`, criterios `AC-xxx` (Given/When/Then), fuera de alcance, preguntas abiertas | Humano aprueba antes del plan |
| Plan | `plan.md`, `data-model.md`, `contracts/` | Cómo: diseño técnico, `actions` y sus DTO, mensajes gRPC, migraciones, riesgos, *Constitution Check*, *Impacto en DW* | Humano aprueba antes de las tareas |
| Tasks | `tasks.md` | Tareas pequeñas y ordenadas, cada una con su prueba y referencias a `FR`/`AC`. Marca `[P]` las paralelizables | Humano aprueba antes de implementar |
| Implementación | código + pruebas | Una tarea a la vez | Pruebas, lint y typecheck en verde |

**Reglas de flujo**
- No escribas código de producción si no hay `tasks.md` aprobado.
- Escribe primero la prueba que falla (por criterio `AC-xxx`), luego el código.
- Una fase cerrada solo se reabre con una spec nueva aprobada: el cierre anterior queda como histórico y se declara **supersedido** en `bitacora.md` y en la hoja de ruta (§7).
- Una tarea = un cambio pequeño y revisable = un commit (`feat(auth): ... [T-007]`, formato Conventional Commits).
- Todo lo ambiguo se marca `[NEEDS CLARIFICATION]` y se pregunta. No inventes requisitos ni "mejoras" no pedidas.
- Al terminar una tarea, informa: qué cambió, qué pruebas pasaron, qué quedó pendiente, y deja una entrada en `bitacora.md`.

### Plantilla mínima de `spec.md`

```markdown
# NNN — Título
## Contexto y objetivo
## Historias de usuario
## Requisitos funcionales
- FR-001: ...
## Requisitos no funcionales
- NFR-001: ...
## Actions involucradas
- NOMBRE_ACCION → Subsistema.Clase.metodo (perfiles con permiso)
## Criterios de aceptación
- AC-001: Given ... When ... Then ...
## Fuera de alcance
## Estados y mapeo al DW (si define estados)
## Preguntas abiertas
- [NEEDS CLARIFICATION] ...
```

## 3. Contexto del sistema

```
Navegador/PWA ──HTTPS/WSS──► Cloudflare ──► cloudflared ──► api-gateway (Nginx :80)
                                                      │
        ┌──────────────────┬──────────────────┬───────┴───────────┐
        ▼ /                ▼ /api/auth/       ▼ /api/viajes/      ▼ /api/delivery/
   frontend-pwa       auth-service       api-viajes           api-delivery
                      HTTP :3001         HTTP/WS :3002        HTTP/WS :3003
                      gRPC :50051
                         │   ▲                 │                    │
   Revoke* / Reload*     │   └─ GetUserContext / GetJwks ──────────┘  (viajes y delivery)
   (solo auth-service)   │
                         ▼          ResolveAndAuthorizeAction (los tres servicios)
              ┌──────────────────────────────────────────────┐
              │ cache-service  (gRPC :50052 · health :3004)  │
              │ ActionMap · PermissionMethodMap              │
              │ RevokedTokensSet · RevokedUsersMap           │
              └───────────────────────┬──────────────────────┘
                                      │ SELECT RBAC (solo lectura; arranque y reload)
                                      ▼
                          Neon: tablas RBAC (dueño auth-service)

   Datos propios:  auth-service ──► Neon (identidad, sesiones, RBAC)
                   api-viajes   ──► Neon (viajes, flota, zonas, pagos)
                   api-delivery ──► MongoDB Atlas: db_delivery

etl-worker (Python): lee Neon (solo lectura) + Atlas (solo lectura) ──► Neon DW (esquema en estrella)
```

- Nginx ↔ servicios: **HTTP/WS**. Servicio ↔ servicio: **gRPC**. Nginx no traduce protocolos; solo enruta por prefijo y elimina el prefijo en las rutas HTTP directas. Los dos `POST /api/<servicio>/execute` se desvían al traductor interno de `gateway/src/`, que los convierte al RPC `Execute` por gRPC. El traductor no valida JWT/RBAC; la validación sigue en el servicio. `cache-service` no tiene ruta en el gateway.
- **`cache-service` es "nuestro Redis".** Al arrancar carga desde Neon (solo lectura) el `ActionMap`, el `PermissionMethodMap` (`"Trips_Trip_requestTrip_2" → true`) y mantiene en RAM el `RevokedTokensSet` (`jti`) y el `RevokedUsersMap` (`userId → since`). Una sola réplica.
- `auth-service` ya **no guarda mapas ni estado en RAM**: solo escribe en `cache-service` cuando cambia algo (logout, cambio de perfil, administración del RBAC).
- Delivery obtiene `email` y `ciudad` del usuario vía gRPC a `auth-service` (`GetUserContext`), fuera del camino caliente de cada petición.

### Qué es una `action`

El cliente solo conoce el prefijo del servicio y envía un contrato genérico:

```json
POST /api/viajes/execute
Authorization: Bearer <access_token>

{ "action": "REQUEST_TRIP", "params": { "originZoneId": 3, "destinationZoneId": 7, "category": "ESTANDAR" } }
```

La tabla `metodo` tiene la columna `action` (`VARCHAR(80) NOT NULL UNIQUE`) que asocia cada acción pública con su `(subsistema, clase, metodo)` físico. Si el backend se refactoriza, el frontend no se toca: solo se actualiza esa fila.

### Flujo de una petición `POST /execute` (ejemplo en `api-viajes`)

1. **Gateway:** quita el prefijo y reenvía `POST /execute` a `api-viajes:3002`.
2. **`verifyJwt`:** verifica firma y expiración en la CPU del propio servicio, con las claves públicas que obtuvo de `auth-service` por gRPC (`GetJwks`, al arrancar y ante un `kid` desconocido). Extrae `{ sub, email, perfiles, jti, iat }`.
3. **`authRbac`:** llama por gRPC a `cache-service` `ResolveAndAuthorizeAction({ jti, userId, iat, perfilIds, action })`. Este revisa en RAM que el `jti` y el usuario no estén revocados, traduce la `action` con el `ActionMap` y valida `Subsistema_Clase_metodo_perfilId`. Responde `{ allowed, subsistema, clase, metodo, reason }`. Revocado → 401; sin permiso → 403; `cache-service` caído → 503 (falla cerrado). **Todos los servicios, incluido `auth-service`, usan este mismo paso.**
4. **`validate`:** busca el esquema Zod de la `action` en `src/dtos/` y limpia `params` (400 si son inválidos). Sin esquema registrado, la `action` no se ejecuta.
5. **`Security.executeMethod`:** carga la clase del BO desde `BoMap`/`ClaseCache`, valida nombres (`^[A-Za-z0-9]+$`), bloquea `constructor` y métodos no propios del prototipo, instancia `new Clase(db, userContext)` con `userContext = { usuarioId, email, perfiles, requestId }` (nunca el request de Fastify) y ejecuta el método.
6. **Respuesta:** `{ ok: true, data }`, o `problem+json` si el BO lanza `ErrorNegocio`.

Las rutas de sesión (`/login`, `/register`, `/refresh`, `/logout`, `/.well-known/jwks.json`) son endpoints HTTP explícitos de `auth-service` (`authRoutes.ts`), porque manejan cookies `HttpOnly` y emisión de JWT.

### Quién escribe en `cache-service`

Solo `auth-service`, con una credencial interna en la metadata gRPC (Art. 3.7):

| Evento en `auth-service` | RPC hacia `cache-service` |
|---|---|
| `logout` | `RevokeToken({ jti, expiresAt })` (la entrada se purga al expirar el token) |
| Cambio de perfiles o permisos de un usuario | `RevokeUserTokens({ userId, since })` |
| Cualquier `action` de administración del RBAC | `ReloadPermissions({})` (construye mapas nuevos y los cambia por referencia de forma atómica) |

Los envíos son *best effort* con reintento. Como red de seguridad, `cache-service` DEBERÍA recargar el RBAC cada `CACHE_REFRESH_SECONDS`.

### Contratos gRPC

**`proto/auth.proto`** (dueño `auth-service`)

| RPC | Quién lo llama | Propósito |
|---|---|---|
| `GetUserContext({ userId })` | api-viajes, api-delivery | `email`, `ciudad` y perfiles del usuario |
| `GetJwks({})` | api-viajes, api-delivery | Claves públicas para verificar el JWT sin HTTP entre servicios |

**`proto/cache.proto`** (dueño `cache-service`)

| RPC | Quién lo llama | Propósito |
|---|---|---|
| `ResolveAndAuthorizeAction({ jti, userId, iat, perfilIds, action })` | auth-service, api-viajes, api-delivery | Revocaciones + traducción de la `action` + permiso. Responde `{ allowed, subsistema, clase, metodo, reason }` (`OK`, `REVOKED`, `FORBIDDEN`, `UNKNOWN_ACTION`) |
| `RevokeToken({ jti, expiresAt })` | solo auth-service | Agrega un `jti` al `RevokedTokensSet` |
| `RevokeUserTokens({ userId, since })` | solo auth-service | Invalida los tokens del usuario emitidos antes de `since` |
| `ReloadPermissions({})` | solo auth-service | Recarga el RBAC desde Neon y cambia los mapas de forma atómica |

Se cargan en runtime con `@grpc/proto-loader` (`keepCase: true`), con interfaces TypeScript escritas a mano. Los campos de los `.proto` van en `camelCase`.

## 4. Stack (propuesto; cámbialo solo con aprobación)

| Aspecto | Elección |
|---|---|
| Runtime / lenguaje | Node.js 22 LTS, TypeScript `strict` |
| Gestor de paquetes | `pnpm` (lockfile `pnpm-lock.yaml`) |
| HTTP / WS | Fastify 5 + `@fastify/cookie` + `@fastify/websocket` |
| Validación | Zod (DTO por `action`, configuración, catálogo de queries) |
| gRPC | `@grpc/grpc-js` + `@grpc/proto-loader` (`keepCase: true`), sin generación de código |
| PostgreSQL | `pg`, **SQL puro sin ORM**, sentencias en `queries.yaml` (paquete `yaml`); migraciones en **SQL plano numerado** `db/migrations/NNN_nombre.sql` |
| MongoDB | Driver oficial `mongodb` |
| JWT / hashing | `jose` (EdDSA/RS256 + JWKS), `argon2` |
| Configuración | `dotenv` + Zod en `src/config/env.ts` |
| Logging | `pino` |
| Pruebas | Vitest; integración contra la BD de desarrollo (Neon), sin Testcontainers |
| Calidad | ESLint + Prettier, `tsc --noEmit` |
| Contenedores | Docker multi-stage, usuario no root |

## 5. Estructura de proyectos

Cada servicio es un proyecto independiente (su propio repositorio, o su propia carpeta sin workspaces compartidos). Dentro de cada uno el agente trabaja **solo en ese proyecto**.

```
viceRides/
├── constitucion.md            # reglas no negociables, fuente única
├── agent.md                   # guía operativa global
├── bitacora.md                # decisiones y avances
├── memory.md                  # contexto persistente resumido
├── db/                        # baseline global de la BD operativa
│   ├── init.sql               # ejecución única sobre una base vacía
│   └── schema.dbml            # modelo completo de referencia
├── docker-compose.yml         # orquestación local y red superapp_net
├── gateway/                   # Nginx (template) + traductor HTTP→gRPC en src/; un solo servicio en Compose
├── docs/adr/                  # ADRs globales
├── cache-service/             # dueño de proto/cache.proto; mapas RBAC y revocaciones en RAM
├── auth-service/              # dueño de proto/auth.proto y de las tablas de identidad/RBAC
├── api-viajes/                # dueño de las tablas de viajes
├── api-delivery/              # dueño de db_delivery
└── etl-worker/                # Python
```

Estructura interna de cada servicio TypeScript (ejemplo `auth-service`):

```
auth-service/
├── agent.md                   # específico de este servicio
├── Dockerfile  .dockerignore
├── package.json  pnpm-lock.yaml  tsconfig.json
├── .env.example
├── proto/
│   ├── auth.proto             # dueño en auth-service; copia sincronizada en consumidores
│   └── cache.proto            # dueño en cache-service; copia sincronizada (auth-service la consume)
├── scripts/
│   └── sync-proto.sh          # trae los .proto ajenos (auth.proto / cache.proto) desde su dueño
├── src/
│   ├── bo/                    # objetos de negocio por Subsistema (espejo de RBAC)
│   │   └── <Subsistema>/      # Security/ en auth; Trips/, Fleet/, Billing/ en viajes; Delivery/ en delivery
│   │       ├── <Clase>.ts     # lógica de negocio y máquinas de estado
│   │       ├── loader.ts      # lee, valida y tipa queries.yaml (servicios Postgres)
│   │       └── queries.yaml   # SQL parametrizado (servicios Postgres)
│   ├── config/
│   │   └── env.ts             # dotenv + validación Zod al arrancar
│   ├── database/
│   │   └── Database.ts        # pool pg con SSL (Neon) o cliente mongodb (Atlas)
│   ├── dtos/                  # esquemas Zod y tipos inferidos, uno por action
│   ├── errors/
│   │   └── ErrorNegocio.ts    # errores de dominio tipados → RFC 9457 (problem+json)
│   ├── grpc/                  # server.ts + handlers (solo auth: GetUserContext, GetJwks) / cacheClient.ts (todos) / authClient.ts (viajes y delivery)
│   ├── lib/                   # utilidades transversales sin estado de negocio: logger.ts, problem.ts
│   ├── middlewares/           # validate.ts (Zod), verifyJwt.ts (claves vía GetJwks), authRbac.ts (gRPC a cache-service)
│   ├── routes/
│   │   ├── authRoutes.ts      # solo en auth: /login /register /refresh /logout /.well-known/jwks.json
│   │   └── routes.ts          # POST /execute + /healthz + /readyz (todos los servicios)
│   ├── security/
│   │   └── Security.ts        # motor de reflexión (BoMap, ClaseCache, executeMethod)
│   ├── services/              # JwtService.ts, PasswordService.ts (solo auth)
│   ├── app.ts                 # instancia Fastify, cookies, hooks globales, registro de rutas
│   └── index.ts               # arranque: escanea BOs → levanta HTTP/WS + gRPC y conecta con cache-service
├── db/migrations/             # migraciones propias, solo hacia adelante
├── test/{unit,integration,contract}/
└── specs/NNN-slug/{spec.md,plan.md,tasks.md,data-model.md,contracts/}
```

Estructura interna de `cache-service` (no ejecuta `actions`: sin `bo/`, `dtos/`, `security/` ni `POST /execute`):

```
cache-service/
├── agent.md                   # específico de este servicio
├── Dockerfile  .dockerignore
├── package.json  pnpm-lock.yaml  tsconfig.json
├── .env.example               # DATABASE_URL, CACHE_ADMIN_TOKEN, CACHE_REFRESH_SECONDS, puertos
├── proto/
│   └── cache.proto            # dueño del contrato
├── src/
│   ├── cache/
│   │   ├── CacheStore.ts      # ActionMap, PermissionMethodMap, RevokedTokensSet, RevokedUsersMap; cambio atómico por referencia
│   │   ├── loader.ts          # lee, valida y tipa queries.yaml
│   │   └── queries.yaml       # SELECT de subsistema, clase, metodo, perfil, permiso_metodo
│   ├── config/
│   │   └── env.ts             # dotenv + validación Zod al arrancar
│   ├── database/
│   │   └── Database.ts        # pool pg con SSL (solo lectura)
│   ├── grpc/                  # server.ts, handlers.ts, internalAuth.ts (credencial de los RPC de escritura)
│   ├── lib/                   # logger.ts
│   ├── routes/
│   │   └── health.ts          # /healthz y /readyz (solo para Docker; sin ruta en el gateway)
│   ├── services/
│   │   └── PermissionKeyService.ts   # arma Subsistema_Clase_metodo_perfilId
│   ├── app.ts
│   └── index.ts               # arranque: primera carga completa → readyz → gRPC
├── test/{unit,integration,contract}/
└── specs/NNN-slug/{spec.md,plan.md,tasks.md,data-model.md,contracts/}
```

Estructura de `gateway/` (borde compuesto; no ejecuta `actions`):

```
gateway/
├── nginx.conf.template       # borde HTTP/WS: rate limit, x-request-id, health, 503, WS
├── proto/                    # copias de solo lectura de auth.proto y viajes.proto
├── src/
│   ├── config/               # variables del traductor (sin secretos)
│   ├── grpc/                 # loaders y clientes gRPC de auth/viajes
│   ├── lib/                  # logger y conversión JSON ↔ google.protobuf.Struct
│   ├── routes/               # POST /execute interno del traductor
│   ├── services/             # traducción y mapeo de errores a problem+json
│   └── server.ts             # Fastify en 127.0.0.1:3000
├── scripts/run-local.sh      # arranca y apaga Nginx + traductor
└── test/                     # node:test, PRUEBA PRIMERO por AC-xxx
```

`docker-compose.yml` sigue con un único servicio `gateway` (Nginx). El
traductor se ejecuta con `pnpm` y no se publica ni se contenedoriza en esta fase.

La carpeta `db/` de cada servicio es independiente y contiene únicamente sus
migraciones: `auth-service/db/migrations/` toca solo las tablas de identidad,
sesiones, RBAC y geografía, `api-viajes/db/migrations/` toca solo las tablas de
viajes, flota, zonas y pagos, y `api-delivery/db/` contiene los artefactos de
MongoDB que correspondan (no migraciones SQL). La base es única en `public`
(ADR-0001); el aislamiento entre servicios es por disciplina y revisión, no por
schemas ni roles.
Cada microservicio mantiene su propia carpeta `specs/`; no existe una carpeta
global de specs de negocio compartida. Las decisiones transversales permanecen
en `docs/adr/` y la configuración de orquestación en la raíz.

**Contratos gRPC:** `auth-service` publica `proto/auth.proto` y `cache-service` publica `proto/cache.proto`. Cada consumidor copia a su propio `proto/` solo los que usa, con `scripts/sync-proto.sh`. Nunca se edita la copia.

**Docker:** `tsc` compila a `dist/`, pero no copia archivos que no son TypeScript. El `Dockerfile` DEBE copiar explícitamente cada `queries.yaml` y los `.proto` que el servicio use a `dist/`.

## 6. Convenciones

- **Idioma:** base de datos en español `snake_case`; código, `actions`, `params` y proto en inglés `camelCase`. Consulta el glosario del Art. 4.4 de la constitución. Solo los BO traducen.
- **Actions:** `UPPER_SNAKE_CASE` (`REQUEST_TRIP`, `CREATE_ORDER`, `ASSIGN_PROFILE`). Una `action` por método público de un BO.
- **SQL:** puro, sin ORM, siempre en `queries.yaml`. Parámetros declarados por nombre en `params`; nunca se concatena SQL. Detalle en el Art. 2.5.
- **Errores HTTP:** `application/problem+json` con `code` estable (`AUTH_INVALID_CREDENTIALS`, `TRIP_INVALID_TRANSITION`, ...), generados desde `ErrorNegocio`.
- **Configuración:** variables de entorno validadas con Zod al arrancar. Documenta cada variable en `.env.example` (sin valores reales).
- **Fechas / dinero:** ISO-8601 UTC; montos como cadena decimal + `moneda`; nunca `float`.
- **Logs:** JSON con `requestId`. Nunca tokens, contraseñas ni hashes.
- **Neon:** endpoint *pooled* en runtime, directo en migraciones; *pool* pequeño; asume arranque en frío y usa *timeouts*.

### Estilo de código (obligatorio)

- **Funciones flecha.** Toda función se declara como flecha (`const fn = (…) => …`),
  nunca con la palabra `function`. Aplica a utilidades, *factories*, plugins de
  Fastify, *callbacks*, manejadores y scripts (`.ts` y `.mjs`).
  - **Única excepción justificada:** los **métodos de clase** siguen siendo
    métodos (`static` o de prototipo), porque la flecha los convertiría en
    propiedades de instancia. En particular, los métodos de los BO **DEBEN**
    vivir en el prototipo (Art. 4.5:
    `Object.prototype.hasOwnProperty.call(Clase.prototype, metodo)`); convertirlos
    en propiedades flecha rompería la constitución y el motor de reflexión.
- **Sintaxis moderna y estándar.** `const`/`let` (nunca `var`), `??` y `?.`,
  *spread*, `satisfies`, `Object.freeze`, `import type`, plantillas. Nada de
  `==`, `arguments` ni *callbacks* `function` anidados.
- **Sin relleno.** No se escribe código "por escribir": cada línea aporta. Se
  prefiere lo simple, idiomático y eficiente; se evitan copias y mutaciones
  innecesarias. Si algo ya existe en el lenguaje o el stack, se usa eso.
- **Inmutabilidad por defecto.** Se construyen objetos/colecciones nuevos en vez
  de mutarlos cuando el costo es equivalente.

### Cómo agregar una `action` nueva

1. **Datos (en `auth-service`):** fila en `metodo` con su `action` y permisos en `permiso_metodo`, mediante migración. Requiere aprobación (Art. 9.5). Después de aplicarla, recarga el RBAC (`ReloadPermissions`) o reinicia `cache-service`; sin eso la `action` responde `UNKNOWN_ACTION`.
2. **DTO:** esquema Zod en `src/dtos/` registrado para esa `action`.
3. **BO:** método público en `src/bo/<Subsistema>/<Clase>.ts` con la lógica de negocio.
4. **Query:** sentencia en el `queries.yaml` de ese subsistema (servicios Postgres).
5. **Pruebas:** una por criterio `AC-xxx`, más la validación de queries (Art. 6.5).
6. **Documentación:** la spec lista la `action`; actualiza `bitacora.md`.

## 7. Hoja de ruta (orden obligatorio)

**Fase 0 — Cimientos — CERRADA** (`001-gateway-http-grpc`, 2026-11-22; cierra y supera el hito histórico de `000-gateway-docker` en `2e4d725`)
- Nginx conserva el borde: `:8080`, rate limit, `x-request-id`, `/healthz`, `503` y el proxy WS a `api-viajes`. Sigue siendo el único punto de entrada.
- Detrás de Nginx, `gateway/src/` traduce solo `POST /api/auth/execute` y `POST /api/viajes/execute` a los RPC `Execute` de cada servicio; no valida JWT/RBAC y reenvía la metadata de seguridad.
- `docker-compose.yml` mantiene un único servicio `gateway` (Nginx). Sin Dockerfiles de microservicios, imágenes propias ni scripts `docker:*`; el traductor corre con `pnpm`.
- Cimientos globales en la raíz: `db/` (`init.sql` + `schema.dbml`, incluyendo `metodo.action`) y `docs/adr/` (ADR-0004). Las specs de negocio siguen dentro de cada servicio.

**Fase 1 — `cache-service`** (va primero: solo depende de la base de datos, y el `/execute` y el `logout` de `auth-service` dependen de él)
- `030-cache-carga`: configuración, conexión a Neon en solo lectura, `queries.yaml`, `CacheStore` con cambio atómico de mapas, `CACHE_REFRESH_SECONDS`, `/healthz` y `/readyz` (listo tras la primera carga).
- `031-cache-grpc`: servidor gRPC `:50052` con `ResolveAndAuthorizeAction`, `RevokeToken`, `RevokeUserTokens` y `ReloadPermissions`; credencial interna; rechazo de tokens con `iat` anterior al arranque; pruebas de contrato.

**Fase 2 — `auth-service`**
- `001-auth-schema`: migraciones de las tablas de identidad y RBAC (entidad_federal, ciudad, persona, usuario, perfil, usuario_perfil, refresh_token, RBAC con `metodo.action`), configuración, health. Parte de `init.sql` como baseline.
- `002-registro-login`: registro, login con argon2id, bloqueo por intentos fallidos.
- `003-jwt-refresh`: emisión de JWT, JWKS, rotación de refresh con detección de reutilización, logout (notifica `RevokeToken` a `cache-service`).
- `004-security-engine`: `Security.ts` (BoMap, ClaseCache, `executeMethod`), middlewares (`verifyJwt`, `authRbac`, `validate`) y `POST /execute` (RBAC en RAM, transitorio).
- `005-cache-client`: `auth-service` sin estado: cliente gRPC de `cache-service` (`ResolveAndAuthorizeAction`, `RevokeToken`, `RevokeUserTokens`, `ReloadPermissions`), `authRbac` delega la resolución/autorización y `logout` notifica `RevokeToken`; se retiran `ActionMap`, `PermissionMethodMap` y `RevokedTokensSet`.
- `006-rbac-admin`: BO de administración (perfil, subsistema, menu, opcion, clase, metodo con su `action`, permisos y catálogo geográfico) expuestos como `actions`; notifica `ReloadPermissions` y `RevokeUserTokens` a `cache-service`.
- `007-grpc-contract`: servidor gRPC `:50051` (`GetUserContext`, `GetJwks`), pruebas de contrato.
- `008-hardening`: rate limit, auditoría, revisión de seguridad.

**Fase 3 — `api-viajes` — CERRADA** (`016-calificaciones`, 2026-11-22; infraestructura global `gateway` cerrada en Fase 0)
- `010-motor-execute`: `Security.ts` local, clientes gRPC (`cache-service` y `auth-service`), `verifyJwt`, `authRbac`, `POST /execute`, health.
- `011-zonas`: zona (`ciudad` y `entidad_federal` son tablas de `auth-service`; `zona` las referencia con FK).
- `012-flota`: conductores y vehículos.
- `013-solicitud-viaje`: solicitud, tarifa, máquina de estados, validaciones del esquema.
- `014-ciclo-viaje-ws`: asignación, inicio, fin, cancelación, seguimiento por WebSocket.
- `015-pagos`: pagos con reintentos, idempotencia, multimoneda.
- `016-calificaciones`.

**Fase 4 — `api-delivery`**
- `020-base-delivery`: `Security.ts` local, clientes gRPC (`cache-service` y `auth-service`), MongoDB Atlas, `POST /execute`, colecciones, índices y `schemaVersion`.
- `021-comercios-productos`.
- `022-pedidos`: máquina de estados.
- `023-repartidores`.
- `024-tracking-ws`.

**Fase 5 — Analítica:** `etl-worker` y Data Warehouse (fuera de este documento).

## 8. Definition of Done (por spec)

- [ ] Todos los `AC-xxx` tienen prueba y pasan.
- [ ] Lint, formato y `tsc --noEmit` sin advertencias.
- [ ] *Constitution Check* del plan confirmado.
- [ ] Cada `action` nueva tiene fila en `metodo`, esquema Zod en `dtos/`, método en su BO y prueba.
- [ ] Las queries de `queries.yaml` se validan contra una base real (Art. 6.5).
- [ ] Pruebas de contrato gRPC en verde si la spec toca `proto/auth.proto` o `proto/cache.proto`.
- [ ] Migraciones aplican en una base limpia y son solo hacia adelante.
- [ ] La imagen Docker construye, copia `queries.yaml` y los `.proto` que usa a `dist/`, y arranca.
- [ ] `/healthz` y `/readyz` funcionan.
- [ ] `.env.example` y documentación de `actions` actualizados.
- [ ] *Impacto en DW* documentado.

Un servicio está terminado cuando todas sus specs cumplen el DoD y se ha probado la integración con el gateway.

## 9. Comandos esperados

```bash
# dentro de cada proyecto de servicio
pnpm run dev                  # desarrollo con recarga
pnpm run build                # tsc → dist/ (más copia de queries.yaml y proto)
pnpm run test                 # unitarias
pnpm run test:integration     # contra la BD de desarrollo (Neon), sin contenedores
pnpm run lint && pnpm run typecheck
pnpm run proto:sync           # consumidores: copia auth.proto / cache.proto desde su dueño
pnpm run db:migrate           # servicios con Postgres
docker build -t viceRides/auth-service .

# desde la raíz del backend
docker compose up --build
```

## 10. Reglas de conducta del agente

**Siempre**
- Cita el requisito (`FR-xxx`/`AC-xxx`) que cubre cada cambio.
- Escribe toda función como **flecha** y usa sintaxis **moderna, estándar y sin
  relleno** (ver §6, *Estilo de código*). Los métodos de clase son la excepción.
- Prefiere soluciones simples y pequeñas. No agregues dependencias, servicios o capas sin que el plan lo pida.
- Pide confirmación antes de cambiar `proto/auth.proto`, `proto/cache.proto`, un esquema de base de datos o el catálogo de `actions`.
- Explica brevemente las decisiones con *trade-offs* cuando hay más de una opción razonable.
- Registra avances y decisiones en `bitacora.md`.

**Nunca**
- Modifiques `constitucion.md`, migraciones ya aplicadas, `.env` ni credenciales.
- Escribas secretos en código, logs, ejemplos o commits.
- Ejecutes pruebas o migraciones de desarrollo contra Neon o Atlas de producción o del DW.
- Hagas escrituras en tablas o bases que no sean del servicio.
- Añadas comunicación HTTP entre microservicios, Redis, o servicios nuevos sin enmienda.
- Uses un ORM ni concatenes SQL.
- Guardes mapas de permisos o revocaciones en la RAM de un servicio que no sea `cache-service`, ni invoques `RevokeToken`, `RevokeUserTokens` o `ReloadPermissions` desde un servicio que no sea `auth-service`.
- Pases el `request`/`reply` de Fastify a un BO, ni ejecutes por reflexión un nombre de subsistema, clase o método que no venga del `ActionMap`.
- Marques una tarea como terminada sin pruebas pasando.

**Cuando dudes:** detente, formula la pregunta concreta con las opciones que ves y espera respuesta.

## 11. Primer paso sugerido

Crea `cache-service/specs/030-cache-carga/spec.md` siguiendo la plantilla de la sección 2 y espera aprobación antes de generar el plan. La infraestructura global permanece en la raíz y no se convierte en un microservicio.