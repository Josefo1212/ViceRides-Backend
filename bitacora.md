# Bitácora del Proyecto — ViceRides Backend

Registro cronológico de decisiones, acuerdos de estructura y avances bajo Spec-Driven Development (SDD).

---

## 2026-11-16 — Definición de estructura final

- **Archivos base en raíz:** `constitucion.md` (v1.1.0), `agent.md`, `bitacora.md`, `memory.md`, `db/init.sql` y `db/schema.dbml`.
- **Decisiones confirmadas:**
  - La orquestación y el gateway viven directamente en la raíz (`docker-compose.yml` y `gateway/`).
  - **Migraciones por microservicio:** cada microservicio tiene su propia carpeta `db/migrations/`; `auth-service` modifica solo `auth`, `api-viajes` solo `viajes`, y `api-delivery` mantiene ahí sus artefactos de persistencia que correspondan.
  - Cada microservicio mantiene su propia carpeta `specs/`; no hay specs de negocio compartidas en la raíz.
  - **Independencia de proyectos:** cada microservicio tiene su carpeta autónoma con su propio `package.json`, `pnpm-lock.yaml`, `Dockerfile`, `specs/`, `src/` y `test/` (sin workspaces compartidos).
  - **Gestor de paquetes:** **`pnpm`**.
  - **Primer microservicio de negocio:** `auth-service`.
- **Estructura creada:** carpetas base de `auth-service`, `api-viajes`, `api-delivery` y `etl-worker`, cada una con `db/migrations/` y `specs/`.
- **`db/init.sql` reescrito por el responsable:** pasa a un solo schema `public`, sin roles, sin triggers ni funciones; `monto_total` vuelve a columna normal. Contradice `constitucion.md` Art. 1.3/2.1 (pendiente de decisión o enmienda).
- **Spec redactada:** `auth-service/specs/001-auth-schema/spec.md` (cimientos: proyecto autónomo, configuración, pool, migraciones, health, logs, Docker, SIGTERM).
- **Decisiones del responsable (cierran las preguntas abiertas de la spec):**
  1. La BD se queda **como está**: base única en `public`, sin schemas ni roles (excepción a la constitución → ADR-0001).
  2. Migraciones en **SQL plano numerado** `db/migrations/NNN_nombre.sql`; se descarta `node-pg-migrate`.
  3. **Sin triggers ni funciones almacenadas**: `updated_at` y la lógica viven en los BO.
  4. **Sin Testcontainers**: integración contra la BD de desarrollo en Neon.
  5. Suite de pruebas mínima en 001 (config, salud, migraciones).
  6. `monto_total` lo calcula el backend (`api-viajes`), no la BD.
- **ADR creado:** `docs/adr/0001-baseline-sin-schemas-migraciones-sql-plano.md` (habilita las excepciones a los Art. 1.3, 2.1 y 6.2).
- **Plan redactado:** `auth-service/specs/001-auth-schema/plan.md` + `data-model.md`. Compuerta de Plan abierta: **esperando aprobación humana antes de escribir `tasks.md`**.
- **`agent.md` ajustado:** stack de migraciones (SQL plano) y pruebas (sin Testcontainers).

## 2026-11-16 — Enmienda de constitución y cierre del plan (001)

- **`constitucion.md` enmendado a v3.0.0** (aprobado por el responsable, Art. X):
  - Art. 6.2: las pruebas de integración corren contra la **BD de desarrollo (Neon)**, sin contenedores.
  - Referencias de schema normalizadas: `metodo.action` (sin prefijo `auth.`), tablas de cada servicio descritas por nombre, no por schema.
  - `lib/` añadida al Art. 5.2 (utilidades transversales: logger y `problem+json`).
  - Se añade la sección **Historial de enmiendas**.
- **`docs/adr/0002-estructura-modular-por-subsistema.md`** creado: fija la estructura `bo/`, `config/`, `database/`, `dtos/`, `errors/`, `grpc/`, `lib/`, `middlewares/`, `routes/`, `security/`, `services/` y el sentido de las dependencias.
- **Control de migraciones:** **archivo local** `db/migrations/.migraciones-aplicadas` (en `.gitignore`). **No** se crea tabla de control en la base de datos.
- **Docker diferido:** no entra en 001; no se crean `Dockerfile`, `.dockerignore` ni `docker-compose.yml` todavía.
- **`agent.md` corregido:** se eliminan todas las referencias a `schema auth`/`schema viajes` y a `auth.metodo`/`auth.permiso_metodo`; se agrega `src/lib/` a la estructura de §5.
- **Spec y plan actualizados** en consecuencia (FR-005, FR-010 retirado → Docker a "Fuera de alcance", NFR-002, AC-005, §7, §8, §11, §12, §13; `data-model.md` §3).
- **Compuerta de Plan abierta:** `plan.md` y `data-model.md` listos; **esperando aprobación humana antes de escribir `tasks.md`**.

## 2026-11-16 — Plan ajustado (esqueleto completo) e implementación de 001

- **`plan.md` §2 ampliado:** el árbol refleja el **esqueleto modular completo desde 001** (`bo/Security/{loader.ts,queries.yaml}`, `security/Security.ts`, `dtos/`, `middlewares/`, `grpc/`, `services/`, `routes/{authRoutes.ts,routes.ts}`), sin omitir carpetas clave.
- **`plan.md` §4 ampliado:** se documentan los **puntos de extensión**: `authRoutes.ts` montado y vacío (002–003) y `POST /execute` reservado para conectarse a `security/Security.ts` + `middlewares/` (004), sin reestructurar `app.ts`.
- **`tasks.md` redactado y ejecutado** (`auth-service/specs/001-auth-schema/tasks.md`). Compuerta de Plan aprobada por el responsable.
- **Implementación de 001 (código real):**
  - Proyecto: `package.json` (scripts), `tsconfig.json` (`strict`), `eslint.config.mjs`, `.prettierrc`, `.prettierignore`, `vitest.config.ts`, `.env.example`, `README.md`.
  - `src/config/env.ts` (Zod + dotenv; `ConfigError` sin exponer valores), `src/errors/ErrorNegocio.ts`, `src/lib/{logger.ts,problem.ts}`, `src/database/Database.ts` (`query`/`transaction`/`ping`/`close`).
  - Esqueleto: `src/bo/Security/{loader.ts,queries.yaml}`, `src/security/Security.ts` (`UserContext`), `src/routes/{routes.ts,authRoutes.ts}`, `src/app.ts`, `src/index.ts`, marcadores en `dtos/`, `middlewares/`, `grpc/`, `services/`.
  - `scripts/db-migrate.mjs` con **control local** `.migraciones-aplicadas` y cadena directa; `db/migrations/README.md`.
  - Pruebas: `test/unit/{config,loader,problem}.test.ts` y `test/integration/{health,migrate}.test.ts`.
- **Nota de stack:** `typescript` se fijó en **6.0.3** (no 7.x) porque `typescript-eslint` aún no soporta TS 7.
- **Verificación:** `pnpm run lint`, `pnpm run typecheck`, `pnpm run format` y `pnpm test` (9 pruebas) en verde; `pnpm run test:integration` (5 pruebas) en verde contra la **BD de desarrollo en Neon**; prueba de humo real: `/healthz` 200, `/readyz` 200, 404 → `application/problem+json`, `SIGTERM` → salida 0; `DATABASE_URL` ausente/inválida → salida 1 nombrando la variable (AC-002).
- **Estado:** spec 001 implementada y verificada. Siguiente: **002-registro-login** (nueva spec, compuerta de Spec).

## 2026-11-16 — Regla de estilo de código (funciones flecha y sintaxis moderna)

- **Regla adoptada** (por indicación del responsable): toda función se declara como **flecha** (`const fn = (…) => …`), nunca con `function`; y se usa **sintaxis moderna, estándar y eficiente**, sin escribir código "por escribir".
- **Ubicación:** `agent.md` §6 → nueva subsección **"Estilo de código (obligatorio)"**, y recordatorio en §10 ("Siempre").
- **Excepción justificada:** los **métodos de clase** siguen siendo métodos. En particular, los métodos de los BO **deben** vivir en el prototipo (Art. 4.5: `hasOwnProperty.call(Clase.prototype, metodo)`); una propiedad flecha rompería el motor de reflexión.
- **Retrofit de 001:** se convirtieron a flecha `loadConfig`, `problemFromError`, `createLogger`, `parseQueryCatalog`, `loadQueryCatalog`, `routes`, `authRoutes`, `buildApp`, `bootstrap` y `readApplied` (script). `problemFromError` se reescribió además de forma inmutable (spread condicional).
- **Verificación:** `lint`, `typecheck`, `format`, 9 unitarias y 5 de integración (Neon) en verde. Sin ocurrencias de `function` en `src/` ni `scripts/`.
- **Decisión del responsable:** la regla queda **solo en `agent.md`** (no se enmienda `constitucion.md`). Además, se **elimina** de `agent.md` §5 la línea `constitucion.md # copia fija` dentro de la estructura por servicio: rige **una sola copia** en la raíz.

## 2026-11-16 — Spec 002 redactada (compuerta de Spec)

- **`auth-service/specs/002-registro-login/spec.md` creada** (borrador, esperando aprobación).
- **Alcance:** registro (`POST /register`, alta atómica persona + usuario + `usuario_perfil` con perfil `Pasajero`), verificación de credenciales con **argon2id** y **bloqueo temporal por intentos fallidos**. Mensajes de login sin enumeración (mismo `401` para usuario inexistente y contraseña incorrecta).
- **Frontera con 003:** `002` **no emite tokens**; JWT/JWKS/refresh/logout son de `003`. `002` **no aporta migraciones** (las tablas ya están en `db/init.sql`) y **no expone `actions`** (rutas HTTP explícitas, Art. 4.2).
- **Piezas nuevas:** `bo/Security/Usuario.ts`, `services/PasswordService.ts`, esquemas Zod en `dtos/` y consultas en `bo/Security/queries.yaml`.
- **Decisiones propuestas:** perfil por defecto `Pasajero`; umbral 5 intentos / 15 min configurables; argon2id OWASP (19 MiB, t=2, p=1); códigos `VALIDATION_ERROR`/`AUTH_DUPLICATE`/`AUTH_INVALID_CREDENTIALS`/`AUTH_ACCOUNT_DISABLED`/`AUTH_ACCOUNT_LOCKED`; contrato de éxito `{ ok, data }`.
- **Preguntas abiertas:** resueltas en la compuerta → **(A)** `/login` lo expone `003` (002 entrega solo `/register` + la lógica de login en el BO); registro de **8 campos** con contraseña de **mínimo 8**.
- **Estado:** spec **aprobada**; plan y modelo de datos redactados.

## 2026-11-16 — Plan de 002 redactado (compuerta de Plan)

- **`auth-service/specs/002-registro-login/plan.md` y `data-model.md` creados** (borrador, esperando aprobación).
- **Diseño:** `services/PasswordService.ts` (factory argon2id + `verifyDummy` en tiempo constante), `bo/Security/lockout.ts` (política pura), `bo/Security/Usuario.ts` (BO: `registrar` transaccional y `verificarCredenciales`), ampliación de `bo/Security/loader.ts` (params por nombre + validación de `$n`, Art. 2.5), DTOs Zod y `POST /register` en `authRoutes.ts`.
- **Contrato HTTP en inglés `camelCase`** (`idCard`, `firstName`, `cityId`, …) y dominio/`userContext` en español (Art. 4.4/4.5); el BO traduce.
- **Unicidad por restricciones de BD** (`23505` → `AUTH_DUPLICATE`; `23503` → `VALIDATION_ERROR`), sin pre-chequeo.
- **Nuevas variables:** `ARGON2_MEMORY_KIB/TIME_COST/PARALLELISM`, `AUTH_MAX_INTENTOS`, `AUTH_BLOQUEO_MINUTOS`, `AUTH_PASSWORD_MIN_LENGTH`.
- **Sin migraciones** (las tablas ya están en el baseline). Se corrige la suposición `/api/auth/v1` de `001` §6: rutas `/register` y `/login` sin versión (Art. 4.2).
- **Estado:** compuerta de Plan abierta. No se escribe `tasks.md` ni código hasta la aprobación.

## 2026-11-16 — Plan de 002 aprobado y tasks redactadas (compuerta de Tasks)

- **Plan y modelo de datos de 002 aprobados** por el responsable. Convención confirmada: **contrato HTTP en inglés `camelCase`**, dominio/`userContext` en español.
- **`auth-service/specs/002-registro-login/tasks.md` creado** (borrador, esperando aprobación): T-001…T-011 en 4 fases (config/utilidades de seguridad; datos y BO; ruta y cableado; verificación).
- **Estado:** compuerta de Tasks abierta. No se escribe código de producción hasta la aprobación.

## 2026-11-16 — Implementación de 002 (registro y autenticación de credenciales)

- **`tasks.md` de 002 aprobado** por el responsable; se pidió **un commit por tarea**.
- **Commit base del repositorio** creado (`chore: baseline del repositorio (001-auth-schema implementado)`) y luego **un commit por tarea** T-001…T-010 (T-009 es solo verificación, sin cambios de archivos).
- **Hallazgo de entorno:** la **BD de desarrollo (Neon) tenía el esquema pero sin datos semilla** (0 perfiles, 0 ciudades, 0 subsistemas); `init.sql` no se puede re-ejecutar por su guardia. Decisión del responsable: **las pruebas crean y limpian sus propios datos** (incluido el perfil `Pasajero` si falta); no se alteró la BD fuera de las pruebas.
- **Implementación (T-001…T-010):**
  - `src/config/env.ts` + `.env.example`: `ARGON2_MEMORY_KIB` (19456), `ARGON2_TIME_COST` (2), `ARGON2_PARALLELISM` (1), `AUTH_MAX_INTENTOS` (5), `AUTH_BLOQUEO_MINUTOS` (15), `AUTH_PASSWORD_MIN_LENGTH` (8).
  - `src/services/PasswordService.ts`: factory `createPasswordService` (argon2id + `verifyDummy` con hash señuelo precomputado).
  - `src/bo/Security/lockout.ts`: política pura (`estaBloqueado`, `siguienteFallo`).
  - `src/bo/Security/loader.ts` ampliado (description opcional, validación de `$n` vs `params.length`, helper `bind`) y `queries.yaml` con 7 sentencias del subsistema Security.
  - `src/dtos/{registro,login}.dto.ts`: Zod con normalización de `email`/`username` y contraseña configurable.
  - `src/errors/ErrorNegocio.ts` + `src/lib/problem.ts`: `VALIDATION_ERROR` (400), `AUTH_DUPLICATE` (409), `AUTH_INVALID_CREDENTIALS` (401, genérico), `AUTH_ACCOUNT_DISABLED` (403), `AUTH_ACCOUNT_LOCKED` (423).
  - `src/bo/Security/Usuario.ts`: `registrar` (transacción persona+usuario+`usuario_perfil` con perfil `Pasajero`; `23505`→`AUTH_DUPLICATE`, `23503`→`VALIDATION_ERROR`) y `verificarCredenciales` (bloqueo + argon2id + reset/`ultimo_acceso`; `updated_at` por aplicación).
  - `src/routes/authRoutes.ts`: `POST /register` (Zod + `201 { ok, data }`); `src/app.ts` construye `PasswordService`/política y carga `queries.yaml`; `src/index.ts` pasa `config`.
  - `scripts/copy-assets.mjs` + script `build`: copia los `*.yaml` de `src/` a `dist/` (necesario para arrancar el build; el catálogo no lo emite `tsc`).
  - Pruebas: unitarias `password`, `lockout`, `registro.dto`, `login.dto`, `loader` y ampliaciones de `config`/`problem`; integración `registro` (AC-001…AC-005) y `login` (AC-006…AC-011) con fixtures temporales (`test/integration/support/auth-fixtures.ts`) que se limpian al terminar. `fileParallelism: false` para evitar carreras sobre el perfil `Pasajero`.
- **Verificación:** `pnpm run lint`, `pnpm run typecheck` y `pnpm run format` sin advertencias; **28/28** unitarias y **17/17** de integración (Neon) en verde; build + humo del `dist/`: `/healthz` 200, `/readyz` 200, `/register` inválido → 400 `problem+json`, `SIGTERM` → apagado ordenado; BD de desarrollo devuelta a su estado (0 filas de prueba).
- **Estado:** spec 002 **implementada y verificada**. Siguiente: **003-jwt-refresh** (emisión de JWT, `/login`, `/refresh`, `/logout`, JWKS).

## 2026-11-17 — Spec, plan y tasks de 003 (compuertas de Spec/Plan/Tasks)

- **`auth-service/specs/003-jwt-refresh/{spec.md,plan.md,data-model.md,tasks.md}` creados y aprobados** por el responsable (compuertas de Spec, Plan y Tasks).
- **Alcance:** `POST /login` (expone la verificación de credenciales de 002 y emite la sesión), `POST /refresh` (rotación con detección de reutilización), `POST /logout` (revoca familia + `jti`) y `GET /.well-known/jwks.json` (clave pública).
- **Decisiones aprobadas:** **EdDSA (Ed25519)** con `jose`; claves en `.env` (el agente genera un par de **desarrollo**, gitignored); access token en el **cuerpo** (`data.accessToken`, `Bearer`) y refresh **opaco** solo en cookie `HttpOnly` (`vr_refresh`, `Path=/api/auth`, `Secure`, `SameSite=Lax`); TTLs **15 min / 7 días** configurables; `003` crea `RevokedTokensSet` y `logout` revoca el `jti`; un único `AUTH_REFRESH_INVALID` (401) para todo fallo de refresh; **sin migraciones** (tabla `refresh_token` del baseline); `debe_cambiar_clave` fuera de alcance.
- **Estado:** compuertas cerradas; implementación iniciada con un commit por tarea.

## 2026-11-17 — Implementación de 003 (JWT, JWKS, rotación de refresh y logout)

- **`tasks.md` de 003 aprobado** por el responsable; un commit por tarea T-001…T-007 (T-008/T-009 son verificación, sin commit).
- **Implementación (T-001…T-007):**
  - `src/config/env.ts` + `.env.example`: `JWT_ALG` (EdDSA), `JWT_KID`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_PRIVATE_KEY`/`JWT_PUBLIC_KEY` (**obligatorias**, PEM con `\n` escapados y normalización en Zod), `ACCESS_TOKEN_TTL_MIN` (15), `REFRESH_TOKEN_TTL_DIAS` (7), `REFRESH_COOKIE_NAME` (`vr_refresh`), `REFRESH_COOKIE_PATH` (`/api/auth`), `COOKIE_SECURE` (true).
  - `src/security/RevokedTokensSet.ts`: `Map` en RAM `jti → exp` con `add`/`has`/`prune`/`size` (poda al agregar).
  - `src/services/JwtService.ts`: factory `createJwtService` (`signAccess`/`verifyAccess`/`jwks`) con **validación síncrona** del PEM (`node:crypto` `KeyObject` + `jose`), de modo que `buildApp` sigue síncrono y el servicio falla al arrancar (NFR-005); `jwks` memoizado sin material privado.
  - `src/errors/ErrorNegocio.ts` + `src/lib/problem.ts`: `AUTH_REFRESH_INVALID` (401).
  - `src/bo/Security/queries.yaml`: 6 sentencias nuevas (`InsertarRefreshToken`, `BuscarRefreshTokenBloqueando` con `FOR UPDATE`, `BuscarRefreshToken`, `RevocarRefreshToken`, `RevocarFamilia`, `ObtenerUsuarioSesion`).
  - `src/bo/Security/Sesion.ts`: BO con `iniciar`/`rotar`/`cerrar`; refresh opaco (`randomBytes(32).base64url`) guardado solo como **SHA-256 hex**; rotación **transaccional** con bloqueo de fila; reutilización → revoca la familia (la revocación se confirma antes de lanzar, no se hace `ROLLBACK`); usuario inactivo/expirado/revocado → `AUTH_REFRESH_INVALID`; `JwtService` inyectado (patrón de `Usuario` + `PasswordService`).
  - `src/routes/authRoutes.ts`: `POST /login`, `POST /refresh`, `POST /logout` (compone la revocación del `jti` best-effort; un BO no puede importar `security/`, Art. 5.2) y `GET /.well-known/jwks.json`; `src/app.ts` registra `@fastify/cookie`, construye `JwtService`/`RevokedTokensSet` (inyectable en pruebas) y pasa las opciones.
  - Pruebas: unitarias `jwt`, `revoked-tokens` y ampliaciones de `config`/`problem`/`loader`; integración `sesion` (AC-001…AC-012) con limpieza en `afterAll` que ahora borra también `refresh_token` (FK a `usuario`) en `support/auth-fixtures.ts`.
- **Verificación:** `pnpm run lint`, `pnpm run typecheck` y `pnpm run format` sin advertencias; **42/42** unitarias y **28/28** de integración (Neon) en verde; build + humo del `dist/` (`/healthz` 200, `/.well-known/jwks.json` 200 con `kty,crv,kid,alg,use,x` y sin `d`, `/login` inexistente → 401 `AUTH_INVALID_CREDENTIALS`); BD de desarrollo devuelta a su estado (0 filas de prueba).
- **Estado:** spec 003 **implementada y verificada**. Siguiente: **004-security-engine** (motor de reflexión, middlewares `verifyJwt`/`authRbac`, `POST /execute`).

## 2026-11-17 — Spec, plan y tasks de 004 (compuertas de Spec/Plan/Tasks)

- **`auth-service/specs/004-security-engine/{spec.md,plan.md,data-model.md,tasks.md}` creados y aprobados** por el responsable (compuertas de Spec, Plan y Tasks).
- **Alcance:** el camino de ejecución `POST /execute` con `{ action, params }`: motor de reflexión (`refreshBo`/`BoMap`/`ClaseCache`/`executeMethod`), cachés en RAM cargadas de la BD (`ActionMap`, `PermissionMethodMap`), middlewares `verifyJwt` → `authRbac` → `validate`, y la ruta `POST /execute` (Art. 3.3, 4.2, 4.5).
- **Decisiones aprobadas (4 preguntas cerradas):**
  1. **Se siembra una `action` real** `GET_MY_PROFILE` → `Security.Perfil.miPerfil` con migración y permisos para los cuatro perfiles (el catálogo completo es de `005`); aprobación explícita Art. 9.5.
  2. `action` **desconocida → `403 FORBIDDEN`** (deny by default, no revela el catálogo).
  3. `action` **sin esquema Zod → `500 INTERNAL_ERROR`** en runtime, con **aviso por log** en el arranque (no se aborta).
  4. `x-request-id` entrante **se adopta** tal cual; si falta, `randomUUID()`.
- **Diseño:** `UserContext` se mueve a `src/lib/context.ts` (transversal, para que los BO reflejables no importen `security/`); `buildApp` sigue **síncrono** y `index.ts` ejecuta `refreshBo()` + `loadCaches()` antes de `listen`; el motor se **inyecta** en `buildApp` (como `revoked` en 003) para las pruebas.
- **Fuera de alcance:** CRUD RBAC e invalidación de caché (`005`), gRPC/`proto/auth.proto` (`006`), rate limit (`007`).
- **Estado:** compuertas cerradas; implementación iniciada con un commit por tarea.

## 2026-11-17 — Implementación de 004 (motor de reflexión, RBAC y `POST /execute`)

- **`tasks.md` de 004 aprobado** por el responsable; un commit por tarea T-001…T-009 (T-010/T-011 son verificación, sin commit).
- **Implementación (T-001…T-009):**
  - `src/lib/context.ts`: `UserContext` transversal (movido desde `security/Security.ts`, que lo re-exporta).
  - `src/errors/ErrorNegocio.ts` + `src/lib/problem.ts`: `AUTH_TOKEN_INVALID` (401, `tokenInvalid()`) y `forbidden()` (403).
  - `src/bo/Security/queries.yaml`: `CargarActionMap` y `CargarPermissionMethodMap` (solo filas activas, sin parámetros).
  - `src/security/Security.ts`: motor `createSecurity({ db, queries, boRoot? })` con `refreshBo()` (escaneo recursivo PascalCase de `bo/`, excluye `loader.ts`/`lockout.ts`), `loadCaches()`, `resolveAction`, `isAllowed` (deny by default), `executeMethod` (guardas `^[A-Za-z0-9]+$`, bloqueo de `constructor`, `hasOwnProperty` del prototipo, `import()` dinámico solo desde `BoMap`, `ClaseCache`, `new Clase(db, userContext)`) y `permissionKey`; ampliación de módulo de Fastify (`security`, `userContext`, `actionDescriptor`).
  - `src/middlewares/{verifyJwt,authRbac,validate}.ts`: verificación **local** de firma/expiración + `jti` revocado (401); resolución y autorización por `ActionMap`/`PermissionMethodMap` (403, deny by default); validación de `params` con el esquema Zod de la `action` (400; sin esquema 500).
  - `src/dtos/actions.ts`: registro `action → esquema Zod` (`GET_MY_PROFILE: z.strictObject({})`) con `schemaFor`.
  - `src/bo/Security/Perfil.ts`: primer BO **reflejable** `(db, userContext)` con `miPerfil()` en el prototipo; catálogo cargado una vez al importar el módulo.
  - `db/migrations/001_security_actions.sql`: migración **idempotente y autosuficiente** (subsistema `Security`, los cuatro perfiles, clase `Perfil`, método `miPerfil`/`GET_MY_PROFILE` y `permiso_metodo` para los cuatro perfiles). Aplicada a la BD de desarrollo con `pnpm run db:migrate` (aprobada, Art. 9.5); es la primera migración del servicio.
  - `src/routes/routes.ts`: `POST /execute` con `preHandler: [verifyJwt, authRbac, validate]` y respuesta `200 { ok, data }`; `src/app.ts` decora `security`, adopta `x-request-id` en `genReqId` y pasa las dependencias; `src/index.ts` ejecuta `refreshBo()` + `loadCaches()` antes de `listen` y avisa por log de las `action` sin esquema.
  - Pruebas: unitarias `security` (motor, fixture en `test/unit/fixtures/bo/`) y `actions`, más ampliaciones de `problem`/`loader`; integración `execute` (AC-003…AC-014) con datos temporales propios (perfil sin permiso, `metodo` sin esquema) y limpieza en `afterAll`.
- **Verificación:** `pnpm run lint`, `pnpm run typecheck` y `pnpm run format` sin advertencias; **53/53** unitarias y **40/40** de integración (Neon) en verde; build + humo del `dist/` (`BoMap` con las tres clases, `ActionMap` con `GET_MY_PROFILE`, `/healthz` 200, `/readyz` 200, `/execute` sin token → 401 `AUTH_TOKEN_INVALID`); BD de desarrollo con el catálogo RBAC (1 subsistema, 4 perfiles, 1 clase, 1 método, 4 permisos) y **sin filas de prueba**.
- **Estado:** spec 004 **implementada y verificada**. Siguiente: **005-rbac-admin** (CRUD de administración e invalidación de caché).

## 2026-11-18 — Enmienda v4.0.0 (`cache-service`) y spec 030 (compuerta de Spec)

- **`constitucion.md` enmendado a v4.0.0** (aprobado, Art. X): se añade `cache-service` como **único** almacén en RAM del proyecto (Arts. 1.1, 1.3, 1.4, 3.2, 3.3, 3.7, 4.1, 5.2, 9.6); `auth-service` queda **sin estado** y puede escalar; se añade `proto/cache.proto` y `GetJwks` por gRPC; `cache-service` pasa a ser el primero en el orden de implementación (Art. 9.6).
- **`docs/adr/ADR-0003-cache-service.md` aceptado:** contexto (separar identidad de autorización), decisión, alternativas (Redis externo, caché local, *snapshot*) y consecuencias (un servicio más en el camino caliente, revocaciones solo en RAM).
- **`agent.md` actualizado:** arquitectura (`cache-service` como "el Redis propio"), estructura interna de `cache-service`, roadmap (`030-cache-carga`, `031-cache-grpc`; `cache-service` primero), contratos gRPC separados (`auth.proto`/`cache.proto`), `proto:sync` y reglas de conducta (nada de mapas/revocaciones fuera de `cache-service`).
- **Spec `cache-service/specs/030-cache-carga/spec.md` creada y aprobada** (compuerta de Spec): cimientos de `cache-service` — proyecto autónomo, configuración Zod, conexión a Neon en **solo lectura** (sin migraciones ni carpeta `db/`), `src/cache/{queries.yaml,loader.ts}`, `CacheStore` con **cambio atómico por referencia** (`ActionMap`, `PermissionMethodMap`, `RevokedTokensSet`, `RevokedUsersMap`), recarga periódica (`CACHE_REFRESH_SECONDS`, 300 s) y `/healthz`/`/readyz` en `:3004`.
- **Decisiones aprobadas (3 preguntas cerradas):** (1) si la **primera carga** falla, el proceso **falla rápido** (exit ≠ 0, no arranca `not ready`); (2) el `CacheStore` de `030` incluye los **cuatro mapas** (las revocaciones sin superficie externa hasta `031`); (3) **Docker diferido** en `030`.
- **Estado transitorio:** `auth-service` (004) todavía conserva sus mapas en RAM y su `RevokedTokensSet`; el refactor para consumir `cache-service` por gRPC (Art. 1.4, incluido `logout` → `RevokeToken`) es una **spec posterior de `auth-service`** y queda fuera de `030`.
- **Estado:** compuerta de Spec cerrada. Siguiente: **plan de `030-cache-carga`** (compuerta de Plan).

## 2026-11-18 — `cache-service` 030 implementada (Plan, Tareas y cierre)

- **Plan y tareas aprobados** (`cache-service/specs/030-cache-carga/{plan.md,data-model.md,tasks.md}`): 11 tareas, una por commit (`feat(cache): … [T-00N]`), escribiendo primero la prueba por `AC-xxx`.
- **Entregado (`030-cache-carga`):**
  - Proyecto pnpm autónomo (T-001): `package.json` (sin `db:migrate`), `tsconfig` strict, ESLint/Prettier, `vitest.config.ts` (`fileParallelism: false`), `.gitignore`, `.env.example`, `README.md` y `scripts/copy-assets.mjs`.
  - `src/config/env.ts` (T-002): `dotenv` + Zod + `ConfigError` (`PORT=3004`, `GRPC_PORT=50052`, `CACHE_REFRESH_SECONDS=300`, `CACHE_ADMIN_TOKEN` opcional); `src/lib/{logger,problem}.ts`.
  - `src/database/Database.ts` (T-003): pool `pg` de **solo lectura** (`query`/`ping`/`close`), **sin** `transaction`.
  - `src/cache/{queries.yaml,loader.ts}` (T-004): `CargarActionMap`/`CargarPermissionMethodMap` (solo `SELECT`) + contrato del catálogo duplicado (Art. 1.5) + `buildSnapshot`; `src/services/PermissionKeyService.ts`.
  - `src/cache/CacheStore.ts` (T-005): `CacheSnapshot` inmutable con **cambio atómico por referencia**; `RevokedTokensSet` (`jti → exp` con poda), `RevokedUsersMap` (`userId → since`, conserva el mayor) y `startedAt`/`loadedAt`.
  - `src/routes/health.ts` + `src/app.ts` (T-006): `GET /healthz` (sin BD) y `GET /readyz` (200 tras la primera carga; 503 `CACHE_NOT_READY`); `genReqId` adopta `x-request-id`; handlers `problem+json` 500/404.
  - `src/services/CacheRefresher.ts` (T-007): recarga periódica; ante fallo **conserva** los mapas previos.
  - `src/index.ts` (T-008): primera carga **antes** de `listen` con **fallo rápido** (exit ≠ 0), refresco y apagado ordenado por `SIGTERM`/`SIGINT`.
- **Verificación (T-009…T-011):** `lint`, `typecheck` y `format` sin advertencias; **26/26** unitarias y **6/6** de integración (Neon, ADR-0001) en verde; build + humo del `dist/` (`/healthz` 200, `/readyz` 200, `SIGTERM` → exit 0, logs JSON). `cache-service` **solo** ejecuta `SELECT`; sin `db/` ni migraciones. Docker **diferido** por decisión del responsable.
- **Estado:** spec 030 **implementada y verificada**. Siguiente: **031-cache-grpc** (servidor gRPC `:50052`, `ResolveAndAuthorizeAction`/`RevokeToken`/`RevokeUserTokens`/`ReloadPermissions`, credencial interna y `proto/cache.proto`).

## 2026-11-18 — Spec, plan y tareas de 031 (compuertas de Spec/Plan)

- **`cache-service/specs/031-cache-grpc/{spec.md,plan.md,data-model.md,tasks.md}` creados y aprobados** por el responsable (compuertas de Spec, Plan y Tasks).
- **Alcance:** publicar el contrato gRPC de `cache-service` (`:50052`, paquete `vicerides.cache.v1`, servicio `CacheService`) con cuatro RPC: `ResolveAndAuthorizeAction` (lectura abierta), `RevokeToken`, `RevokeUserTokens` y `ReloadPermissions` (escritura con credencial interna `x-cache-token`).
- **Decisiones aprobadas (Q1–Q4):** (1) *server reflection* solo cuando `NODE_ENV !== 'production'`; (2) `iat >= since` sigue vigente hasta expirar (el TTL de 15 min acota la ventana); (3) `action` mal formada (no vacía) → `UNKNOWN_ACTION` (solo vacía → `INVALID_ARGUMENT`); (4) las pruebas de contrato enlazan a un puerto **efímero** (`:0`).
- **Diseño:** `proto/cache.proto`; `src/grpc/{proto,credential,handlers,server}.ts`; `src/services/AuthorizationService.ts` (puro, precedencia `REVOKED` → `UNKNOWN_ACTION` → `FORBIDDEN` → `OK`); `CacheRefresher.reload()` (propaga el fallo; `refreshNow()` lo conserva); `CACHE_ADMIN_TOKEN` pasa a **obligatoria**; timestamps `int64` en **segundos** y conversión a ms en el handler; sin `server.start()` (`bindAsync` ya escucha).
- **Estado:** compuertas cerradas; implementación iniciada con un commit por tarea.

## 2026-11-18 — `cache-service` 031 implementada (servidor gRPC y cierre)

- **`tasks.md` de 031 aprobado** por el responsable; un commit por tarea T-001…T-011 (T-009 es solo verificación, sin cambios de archivos).
- **Entregado (`031-cache-grpc`):**
  - `proto/cache.proto` + `src/grpc/proto.ts` (T-001): contrato `proto3` con los cuatro RPC y el enum `Reason`; `loadCacheProto()` con `keepCase`/`longs:Number`/`enums:Number`, `PROTO_PATH` relativo al módulo; dependencias `@grpc/grpc-js`, `@grpc/proto-loader` y `@grpc/reflection`.
  - `src/config/env.ts` (T-002): `CACHE_ADMIN_TOKEN` pasa a `z.string().trim().min(1)` (se elimina `optionalString`); `.env.example` la documenta como obligatoria.
  - `src/services/AuthorizationService.ts` (T-003): `resolveAndAuthorize` puro con revocaciones (`jti`, usuario con `iat < since` y `iat` anterior a `startTime`), traducción por el `ActionMap` y permiso por `permissionKey`; comparación en **segundos** (resolución del `iat`).
  - `src/grpc/credential.ts` (T-004): `safeEqual` (digests SHA-256 + `timingSafeEqual`, no lanza por longitudes distintas) e `isWriteAuthorized`; la credencial nunca se registra.
  - `src/services/CacheRefresher.ts` (T-005): nuevo `reload()` que hace el *swap* atómico y **propaga** el fallo; `refreshNow()` lo conserva y registra (semántica de `030`).
  - `src/grpc/handlers.ts` (T-006): los cuatro RPC finos con validación (`INVALID_ARGUMENT`), guarda de credencial en los de escritura (`UNAUTHENTICATED`), conversión segundos→ms, mapeo de `reason` al enum y `ReloadPermissions` (`{ ok, actionCount, permissionCount }`; fallo → `INTERNAL` conservando los mapas).
  - `src/grpc/server.ts` + `src/index.ts` (T-007): `createGrpcServer` con `start()`/`stop()` y *reflection* solo fuera de producción; el arranque inicia gRPC **antes** de HTTP (fallo → cierre + exit ≠ 0) y el apagado cierra refresco → gRPC → HTTP → pool (`exit 0`); script `test:contract`.
  - Pruebas (T-008/T-010): `test/contract/cache.test.ts` (servidor real en `127.0.0.1:0` y cliente gRPC real sobre el **mismo** `.proto`, sin BD) e `test/integration/grpc.test.ts` (RBAC propio en Neon, arranque real, `ReloadPermissions`, autorización con/sin permiso, `SIGTERM` → exit 0 y fallo rápido sin token).
- **Verificación (T-009…T-011):** `lint`, `typecheck` y `format` sin advertencias; **42/42** unitarias, **13/13** de contrato y **11/11** de integración (Neon, ADR-0001) en verde; build + humo del `dist/`: `/healthz` 200, `/readyz` 200, `ReloadPermissions` → `{ ok: true, actionCount: 1, permissionCount: 4 }`, `ResolveAndAuthorizeAction` desconocida → `UNKNOWN_ACTION` y `SIGTERM` → `exit 0`. `cache-service` sigue **solo** ejecutando `SELECT`; sin `db/` ni migraciones. Docker **diferido**.
- **Estado transitorio:** `auth-service` (004) aún conserva sus mapas en RAM y su `RevokedTokensSet`; su refactor para consumir `cache-service` (`ResolveAndAuthorizeAction`, `RevokeToken`, `RevokeUserTokens`, `ReloadPermissions`) es una **spec posterior de `auth-service`**.
- **Estado:** spec 031 **implementada y verificada**. Siguiente: spec de `auth-service` para consumir `cache-service`; luego `006-grpc-contract` (`proto/auth.proto`/`GetJwks`) y `005-rbac-admin`.

## 2026-11-18 — `auth-service` 005 (cliente de `cache-service`) implementada y verificada

- **`auth-service/specs/005-cache-client/{spec.md,plan.md,tasks.md}` creados y aprobados** (compuertas de Spec, Plan y Tasks). Refactor de `auth-service` para consumir `cache-service` por gRPC y quedar **sin estado**: se eliminan el `ActionMap`, el `PermissionMethodMap` y el `RevokedTokensSet` locales.
- **Decisiones aprobadas (Q1–Q6):** (1) `CacheClient` expone los cuatro RPC (solo `resolveAndAuthorize`/`revokeToken` cableados ahora; `revokeUserTokens`/`reloadPermissions` para `006`); (2) `verifyJwt` guarda `request.accessClaims = { jti, iat }`; (3) `logout` best-effort (200) y el camino caliente **falla cerrado** (503); (4) `CACHE_GRPC_ADDRESS` (`127.0.0.1:50052`), `CACHE_GRPC_TIMEOUT_MS` (2000) y `CACHE_ADMIN_TOKEN` **obligatoria**; (5) `scripts/sync-proto.sh` + `proto:sync`; (6) se elimina el aviso de arranque de `action` sin esquema.
- **Entregado (T-001…T-010, un commit por tarea):**
  - `proto/cache.proto` (copia byte a byte del dueño) + `scripts/sync-proto.sh` + `src/grpc/proto.ts` (`PROTO_PATH` relativo al módulo, `loadCacheProto()` cacheado, `CREDENTIAL_HEADER`, `Reason` y tipos a mano) (T-001).
  - `src/config/env.ts` (T-002): `CACHE_GRPC_ADDRESS`, `CACHE_ADMIN_TOKEN` obligatoria y `CACHE_GRPC_TIMEOUT_MS`; `.env.example` documentado.
  - `src/grpc/CacheClient.ts` (T-003): los cuatro RPC con *deadline* por llamada; `x-cache-token` solo en escrituras; lectura abierta; `close()` síncrono. `test/support/cache.ts`: doble gRPC **real** en proceso (`startCacheDouble`) sobre el mismo `.proto`, con la precedencia del dueño y credencial en escrituras.
  - `src/middlewares/authRbac.ts` (T-006): `ResolveAndAuthorizeAction({ jti, userId, iat, perfilIds, action })`; `OK` fija el descriptor con la ubicación del **response**; `REVOKED` → 401; `UNKNOWN_ACTION`/`FORBIDDEN`/otro → 403; fallo de transporte → **503 (falla cerrado)** con log sin token. `routes.ts`/`app.ts` cablean `cache`+`logger` y crean/decoran el `CacheClient`; `index.ts` cierra el canal gRPC en el apagado ordenado.
  - `src/routes/authRoutes.ts` (T-007): `logout` notifica `RevokeToken({ jti, expiresAt: exp })` best-effort (responde 200 aunque falle); se elimina `src/security/RevokedTokensSet.ts` y su prueba.
  - `src/security/Security.ts` + `queries.yaml` (T-008): se retiran `loadCaches`/`resolveAction`/`isAllowed`/`permissionKey`/`actionMap`/`permissionMethodMap` y las queries `CargarActionMap`/`CargarPermissionMethodMap`; `ActionDescriptor` queda `{ subsistema, clase, metodo }`; `validate` toma la `action` del cuerpo (ya autorizada por `authRbac`) e `index.ts` deja de avisar de `action` sin esquema.
  - `test/integration/execute.test.ts` (T-009): arranca un `cache-service` real en proceso e inyecta un `CacheClient` real; cubre AC-002…AC-006, AC-011, AC-013 (proceso real, `SIGTERM` → exit 0) y AC-014.
- **Verificación (T-010):** `lint`, `typecheck` y `format` sin advertencias; **62/62** unitarias, **11/11** de contrato y **42/42** de integración (Neon, ADR-0001) en verde; build + humo del `dist/` (`/healthz` 200, `/readyz` 200, `register` 201, `login` 200, `POST /execute` 200 con llamada gRPC real al doble y `SIGTERM` → exit 0). `auth-service` queda **sin estado** (solo el motor de reflexión); la credencial interna nunca se registra.
- **Estado:** spec 005 **implementada y verificada**. Siguiente: **006-rbac-admin** (CRUD de administración e invalidación vía `ReloadPermissions`), **007-grpc-contract** (`proto/auth.proto`/`GetJwks`) y **008-hardening**.

## 2026-11-18 — `auth-service` 006 (RBAC administrativo) implementada y verificada

- **`auth-service/specs/006-rbac-admin/{spec.md,plan.md,tasks.md,data-model.md}` creados y aprobados** (compuertas de Spec, Plan y Tasks). Alcance: **solo RBAC** (perfiles, permisos `perfil × action`, asignación administrada y auto-asignación); **sin** gestión de usuarios ni mapa perfil→app (diferido a `009`).
- **Modelo adoptado (backend de referencia `Payroll-Backend`):** sin `perfil_delegacion` ni `perfil.auto_asignable`; la política vive en **código** (`src/bo/Security/rbac-policy.ts`): `PERFIL_PROTEGIDO`, `PERFILES_PRIVILEGIADOS`, `AUTO_ASIGNABLES`, `METODOS_CRITICOS`, `PERMISOS_BASE` y `NOMBRE_PERFIL`. Anti-escalada (`403`) por `PERFILES_PRIVILEGIADOS`; anti-bloqueo (`409`) del último `Superusuario` activo; administración **exclusiva** de `Superusuario`; `Superusuario` no se renombra ni se desactiva (`409`).
- **Perfiles finales (9, independientes y acumulables):** `Pasajero` y `ClienteDelivery` (auto-asignables); `Conductor`, `Repartidor`, `Comercio`, `OperadorFlota`, `Soporte`, `Auditor` (administrados); `Superusuario` (semilla/bootstrap, protegido). `Soporte`/`Auditor` quedan **inertes** (backoffice congelado, `009`).
- **Decisiones aprobadas (Q1–Q10):** invalidación **best-effort** con puerto en `lib/invalidation.ts`; bootstrap por script CLI (`pnpm run rbac:bootstrap -- <email>`); una sola spec `006`; geografía fuera; el registro asigna **solo** `Pasajero`. **Sin preguntas abiertas.**
- **Sin cambio de esquema:** la única migración `db/migrations/002_rbac_admin.sql` es **solo DML idempotente** (9 perfiles, clases `Catalogo`/`Asignacion`, 13 acciones nuevas, permisos base a los 9, `Superusuario` con todo `Security` y un `DELETE` de normalización). **No** toca `db/init.sql`, `db/schema.dbml` ni `001_security_actions.sql`. Alta de las 13 acciones en `metodo.action` **aprobada** en la compuerta del Plan (Art. 9.5).
- **Corrección de diseño:** los permisos base de sesión son **3** (`GET_MY_PROFILE`, `ACTIVATE_MY_PROFILE`, `DEACTIVATE_MY_PROFILE`), no 1: todo perfil puede ver su perfil y activar/desactivar sus perfiles auto-asignables (HU-005). Reflejado en la migración, `rbac-policy.ts`, las pruebas y `data-model.md`.
- **Entregado (T-001…T-012, un commit por tarea):**
  - `002_rbac_admin.sql` + `test/integration/rbac-migracion.test.ts` (T-001); `scripts/rbac-bootstrap.mjs` + `rbac:bootstrap` + `rbac-bootstrap.test.ts` (T-002).
  - `rbac-policy.ts`, `ErrorNegocio.conflict` (409), `dtos/rbac.dto.ts` (13 esquemas Zod) + `rbac-policy`/`rbac.dto` (T-003).
  - `bo/Security/Catalogo.ts` + `ListarSubsistemas`/`ListarAcciones` + `requireQuery` + `rbac-catalogo.test.ts` (T-004).
  - `bo/Security/Perfil.ts`: administración (`listarPerfiles`, `crearPerfil` con plantilla, `editarPerfil`, `cambiarEstadoPerfil`), permisos (`listarPermisos`, `concederPermiso`, `revocarPermiso`) y auto-asignación (`activarMiPerfil`, `desactivarMiPerfil`) + `rbac-perfiles`/`rbac-permisos`/`rbac-autoasignacion` (T-005…T-007).
  - `lib/invalidation.ts` (puerto `InvalidationPort`, no-op sin puerto) cableado en `app.ts` al `CacheClient` con `logger.error` best-effort (T-008); `bo/Security/Asignacion.ts` (`establecerPerfilesUsuario`, `listarPerfilesDeUsuario`) + `rbac-asignacion.test.ts` (T-009).
  - `test/integration/rbac-flujo.test.ts` con `buildApp` + `startCacheDouble` real: `ReloadPermissions` tras perfil/permiso, `RevokeUserTokens({ userId, since })` (segundos) tras cambiar perfiles y `401` posterior, y best-effort con el cache caído (T-010). `test/support/cache.ts` expone `reloadCount`/`revokedUserEntries`.
  - Ajuste de pruebas existentes: los conteos de permisos base se **acotan a los 9 perfiles** (T-011), robustos ante perfiles temporales.
- **Verificación (T-012):** `lint`, `typecheck` y `format` sin advertencias; **77/77** unitarias, **11/11** de contrato y **92/92** de integración (14 archivos, Neon, ADR-0001) en verde; `pnpm run db:migrate` registra `002` (`.migraciones-aplicadas`); build + humo del `dist/` con `cache-service` real: `/healthz` 200, `/readyz` 200, `register` 201, `login` 200, `POST /execute` (`GET_MY_PROFILE`) 200 con `Pasajero` y sin token 401. La invalidación es **post-commit** y **best-effort**; nunca registra el token ni la credencial.
- **Estado:** spec 006 **implementada y verificada**. Siguiente: **007-grpc-contract** (`proto/auth.proto`/`GetJwks`) y **008-hardening**; `009-navegacion-perfiles` (backoffice) queda **diferida**.

## 2026-11-18 — `auth-service` refactor de BO: subsistemas `Session` y `Security`

- **Motivo (solicitud directa):** dejar en `Security` solo lo que es RBAC y extraer a un subsistema `Session` la autenticación y el ciclo de vida de la sesión. Se adopta el modelo del backend de referencia `Payroll-Backend` (`src/bo/{Payroll,Security,Session}`, cada subsistema con su `loader`/`queries.yaml`).
- **Decisiones aprobadas (3 preguntas):** (1) a `Session` van `Sesion`, `Usuario` y `lockout`; (2) **un** `loader.ts` + `queries.yaml` **por subsistema** (Art. 2.5), duplicando las consultas compartidas (`ObtenerPerfiles`, `ObtenerUsuarioSesion`); (3) se siembra el subsistema `Session` en el catálogo de la BD con una migración **solo DML**.
- **Entregado (2 commits):**
  - `refactor(auth): separa el subsistema Session de Security`: `git mv` de `src/bo/Security/{Sesion,Usuario,lockout}.ts` a `src/bo/Session/`; nuevos `src/bo/Session/{loader.ts,queries.yaml}` (registro, credenciales y refresh tokens); `src/bo/Security/queries.yaml` recortado al RBAC; `app.ts` carga el catálogo de Session (`SESSION_QUERIES_PATH`) y `authRoutes.ts` importa desde `../bo/Session/*`. El motor de reflexión (Art. 4.5) deriva el subsistema de la **carpeta**, así que los BO pasan a registrarse como `Session_*`/`Security_*` sin tocar el motor.
  - `feat(auth): siembra el subsistema Session en el catalogo RBAC`: `db/migrations/003_session_subsystem.sql` (INSERT ... ON CONFLICT, **sin** clases/métodos/acciones: los BO de `Session` no se exponen por `/execute`) + `test/integration/rbac-sesion-subsistema.test.ts`.
- **Verificación:** `lint`, `typecheck` y `format` sin advertencias; **78/78** unitarias, **11/11** de contrato y **95/95** de integración (15 archivos, Neon, ADR-0001) en verde; `pnpm run db:migrate` registra `003` (`.migraciones-aplicadas`); build (assets copiados: `dist/bo/{Security,Session}/queries.yaml`) + humo del `dist/` con `cache-service` real: `/healthz` 200, `/readyz` 200, `register` 201, `login` 200, `POST /execute` (`GET_MY_PROFILE`) 200 y sin token 401. La BD de desarrollo queda con 9 perfiles y los subsistemas `Security` y `Session`, sin datos de prueba.
- **Estado:** refactor **implementado y verificado**. La hoja de ruta sigue igual: **007-grpc-contract** y **008-hardening**; `009-navegacion-perfiles` diferida.

## 2026-11-18 — `auth-service` 007 (contrato gRPC de identidad) implementada y verificada

- **`auth-service/specs/007-grpc-contract/{spec.md,plan.md,tasks.md,data-model.md}` creados y aprobados** (compuertas de Spec, Plan y Tasks). Alcance: publicar el **servidor gRPC `:50051`** de `auth-service` y convertirlo en **dueño** de `proto/auth.proto` (Art. 4.1) con `GetUserContext` y `GetJwks`. Frontera: los clientes de `api-viajes`/`api-delivery` son de las Fases 3/4; rate limit/auditoría/reintentos van a `008`.
- **Decisiones aprobadas (Q1–Q5):** usuario inexistente → `found = false` (no `NOT_FOUND`); usuario inactivo → `found = true` con `active = false`; `GetJwks` devuelve `jwksJson` (string JSON, mismo documento que `/.well-known/jwks.json`); lectura **abierta** (sin credencial; el límite es la red interna, Art. 1.2); *reflection* gRPC solo fuera de producción.
- **Sin migraciones y sin `actions`:** `007` no toca `db/init.sql`, `db/schema.dbml`, `metodo.action`, `POST /execute`, `proto/cache.proto` ni `cache-service`. El `.proto` propio se resuelve **relativo al módulo** (`../../proto/auth.proto` desde `src/grpc/` y `dist/grpc/`), así que **no** se copia a `dist/` ni se toca `copy-assets.mjs`.
- **Entregado (T-001…T-008, un commit por tarea):**
  - `proto/auth.proto` (`proto3`, `vicerides.auth.v1`, `AuthService`, `Profile`; campos en `camelCase`) + `src/grpc/authProto.ts` (`AUTH_PROTO_PATH` relativo al módulo, `loadAuthProto()` cacheado con `keepCase/longs/enums`, tipos a mano) + `test/unit/auth-proto.test.ts` (T-001).
  - `src/config/env.ts`: `GRPC_PORT` (default `50051`) + `.env.example` + `config.test.ts` (T-002).
  - `bo/Session/queries.yaml`: query `ObtenerContextoUsuario` (join `usuario`+`persona`+`ciudad`+`entidad_federal`, solo `SELECT`) + `Session.Usuario.obtenerContexto(userId)` que traduce a inglés `camelCase` (Art. 4.4) y devuelve `undefined` si no existe (T-003).
  - `src/grpc/handlers.ts`: `GetUserContext` (blanco → `INVALID_ARGUMENT`; `undefined` → `found = false`; excepción → `INTERNAL` genérico) y `GetJwks` (`JSON.stringify(await jwt.jwks())`); mensajes constantes (T-004).
  - `src/grpc/server.ts` (`createGrpcServer` con `bindAsync`/`tryShutdown`, *reflection* solo fuera de producción) + `app.ts` (decora `app.grpcServer` con un BO `Usuario` del *composition root*) + `index.ts` (arranca el gRPC antes de `listen`; `SIGTERM`/`SIGINT` → gRPC → HTTP → pool → `exit 0`) (T-005).
  - `test/contract/auth.test.ts` (T-006) y `test/integration/grpc-auth.test.ts` (T-007): contrato con cliente gRPC real sobre el mismo `.proto` (AC-002…AC-007, AC-010) e integración contra Neon validando `ObtenerContextoUsuario` real (AC-003, AC-004, AC-008).
- **Desviación señalada:** el plan declaraba "sin dependencias nuevas" (NFR-001), pero Q3/T-005 requieren *reflection*; se añadió `@grpc/reflection@^1.0.4` (mismo paquete que `cache-service`, `031`) en lugar de renunciar a la decisión aprobada.
- **Verificación (T-008):** `lint`, `typecheck` y `format` sin advertencias; **83/83** unitarias, **17/17** de contrato y **100/100** de integración (17 archivos, Neon, ADR-0001) en verde; build + humo del `dist/`: gRPC `:50051` y HTTP `:3001`, `/healthz` 200, `/readyz` 200, `GetJwks` (1 clave, `EdDSA`, `use=sig`, **sin** `d`), `GetUserContext` del `admin_prueba` sembrado (`found=true`, `Caracas`, 9 perfiles, `active=true`) e inexistente (`found=false`), y `SIGTERM` → apagado ordenado con puertos liberados.
- **Estado:** spec 007 **implementada y verificada**. Siguiente: **008-hardening**; `009-navegacion-perfiles` (backoffice) diferida.

## 2026-11-18 — `auth-service` 008 (endurecimiento y auditoría) implementada y verificada

- **`auth-service/specs/008-hardening/{spec.md,plan.md,tasks.md,data-model.md}` creados y aprobados** (compuertas de Spec, Plan y Tasks). Alcance: **endurecimiento HTTP** (límites, timeouts, `trustProxy`, `x-request-id`), **auditoría transversal** (logs + tabla `auditoria`) y **redacción de secretos** en logs. **Excluye** el *rate limit*: pertenece al gateway Nginx (Art. 1.1/3.4).
- **Decisiones aprobadas (Q1–Q6):** (1) auditoría en **logs + tabla `auditoria`**; (2) se registra **solo `userId`**, sin email/identificador en claro (el login fallido guarda el **hash SHA-256** del identificador en `actor_hash`); (3) se audita **toda** acción de `POST /execute`; (4) **sin reintentos** (best-effort, un solo `INSERT`); (5) `trustProxy` **activado** por defecto; (6) se **actualiza `db/schema.dbml`**.
- **Cambio de esquema aprobado (Art. 9.5):** `db/migrations/004_auditoria.sql` crea la tabla **append-only** `auditoria` (`evento`, `resultado`, `usuario_id`, `actor_hash`, `accion`, `motivo`, `objetivo_usuario_id`, `objetivo_perfil_id`, `ip`, `request_id`, `created_at`) con tres índices (`ix_auditoria_usuario`/`_evento`/`_created`), **sin triggers ni funciones** (la política vive en el BO) y **siembra el subsistema `Auditoria`** (solo DML). `db/schema.dbml` refleja la tabla. **No** se toca `db/init.sql`, `001_security_actions.sql`, `proto/cache.proto` ni `cache-service`.
- **Diseño adoptado:** puerto transversal `src/lib/audit.ts` (espejo de `lib/invalidation.ts`, **no-op sin cablear**) cableado en `app.ts` (composition root) hacia el BO `src/bo/Auditoria/{queries.yaml,loader.ts,Evento.ts}` (append-only, **un solo `INSERT`**). El motor de reflexión registra `Auditoria_Evento` (por carpeta PascalCase), sin `metodo` → `/execute` nunca lo invoca.
- **Entregado (T-001…T-011, un commit por tarea):**
  - `src/lib/audit.ts` (T-001); `db/migrations/004_auditoria.sql` + `db/schema.dbml` (T-002); `bo/Auditoria/{loader.ts,queries.yaml,Evento.ts}` (T-003).
  - `src/lib/logger.ts` con `redact` (10 claves sensibles, en raíz y anidadas: `authorization`, `cookie`, `set-cookie`, `password`, etc.) + `destination?` (T-004); `HTTP_*` en `src/config/env.ts` + `.env.example` y `src/lib/requestId.ts` (patrón y resolución de `x-request-id`) (T-005).
  - `src/app.ts` (T-006): `bodyLimit` (64 KiB), `keepAliveTimeout`/`connectionTimeout`, `routerOptions.maxParamLength` (Fastify 5, sin aviso `FSTDEP022`) y `trustProxy`; `genReqId` con `resolveRequestId`; cableado del puerto de auditoría. Además, el manejador de errores preserva el **413** como `application/problem+json` con código estable `PAYLOAD_TOO_LARGE` (FR-009/FR-012).
  - `Cache-Control: public, max-age=<ACCESS_TOKEN_TTL_MIN*60>` en `GET /.well-known/jwks.json` (T-007); eventos del ciclo de sesión en `bo/Session/{Usuario.ts,Sesion.ts}` (+ `RequestMeta.requestId`, `hashIdentificador` SHA-256) (T-008); `RBAC_DENIED` (middleware) y `RBAC_EXECUTE` (ruta `/execute`) (T-009); `x-request-id` por **metadata gRPC** en `src/grpc/handlers.ts` (`requestIdDe` + `resolveRequestId`, log `debug` por llamada) + contrato `grpc-requestid.test.ts` (T-010).
  - `test/integration/auditoria.test.ts` (AC-001…AC-005, AC-014, AC-015, AC-016) y `test/integration/http-hardening.test.ts` (AC-007, AC-009, AC-010, AC-012) con `buildApp` + dobles de cache reales y limpieza por `request_id` (T-011).
- **Desviación de redacción (spec vs plan):** el ejemplo de línea de log del `spec.md` y AC-001 mencionaban un grupo `actor`; el `plan.md`/`data-model.md` aprobados definen `auditLine` **plano**. Se implementó según el **plan** (campos planos). Se deja constancia para aclarar la redacción del spec en una futura revisión.
- **Verificación (T-012):** `lint`, `typecheck` y `format` sin advertencias; **101/101** unitarias (20 archivos), **20/20** de contrato y **112/112** de integración (19 archivos, Neon, ADR-0001) en verde; `pnpm run db:migrate` registra `004` (`.migraciones-aplicadas`); build (`dist/bo/Auditoria/queries.yaml` copiado) + humo del `dist/`: `/healthz` 200, `/readyz` 200, JWKS con `Cache-Control`, `login` 200 con **evento `AUTH_LOGIN` persistido** (`ip=127.0.0.1`, `request_id` de la petición), logs **sin secretos** y `SIGTERM` → apagado ordenado con puertos liberados. `pnpm audit`: 1 hallazgo **moderado** (`minimatch`, dependencia transitiva de herramientas de build, sin impacto en runtime).
- **Estado:** spec 008 **implementada y verificada**. `auth-service` queda **completo** (001…008). Siguiente: `009-navegacion-perfiles` (backoffice, diferida) o el arranque de los microservicios de negocio (`api-viajes`/`api-delivery`).

## 2026-11-18 — `auth-service` 009 (menú por perfil) implementada y verificada

- **`auth-service/specs/009-menu-perfil/{spec.md,plan.md,tasks.md,data-model.md}` creados y aprobados.** Alcance: exponer la acción `GET_MY_MENU` → `Security.Menu.miMenu` por `POST /execute`, **espejo** de `Security/Menu/getOptions(perfilId)` del backend de referencia (`Payroll-Backend`). El front pide el menú del **perfil activo** (o la **unión** de la sesión si no lo indica).
- **Aprobación Art. 9.5 (cambio de catálogo de `actions`):** el responsable autorizó (2026-11-18) el alta de `GET_MY_MENU` en `metodo.action` al aceptar la opción A (endpoint de menú por perfil). **No hay cambio de esquema:** `menu`/`opcion`/`permiso_opcion` ya existen en `db/init.sql`; la migración `005` es **solo DML**.
- **Frontera:** la **navegación** (qué opciones/rutas/iconos existen y qué perfil ve qué) **no** es parte de `009`: no se siembra `opcion`/`permiso_opcion`, así que `GET_MY_MENU` devuelve `{ options: [] }` hasta que se diseñe (spec `009-navegacion-perfiles`, diferida). No se escribió documentación para el front (petición del responsable).
- **Modelo de perfil activo (confirmado):** el perfil activo es **contexto de UI/navegación**, no frontera de autorización. El token lleva **todos** los perfiles y el RBAC autoriza por la **unión**; cambiar de perfil **no** re-emite token. `GET_MY_MENU` solo acota la lectura al perfil pedido, validando que pertenezca a la sesión.
- **Entregado (T-001…T-005, un commit por tarea):**
  - `src/dtos/actions.ts` (T-001): esquema Zod estricto `GET_MY_MENU` con `profileId` **entero positivo opcional** (`z.coerce.number().int().positive().optional()`).
  - `src/bo/Security/Menu.ts` (T-002): BO reflejable `Security.Menu` con método de prototipo `miMenu(input)` (sin `profileId` → unión de `userContext.perfiles`; con `profileId` de la sesión → ese perfil; ajeno → `403`; sesión sin perfiles → `{ options: [] }` sin consultar) + query `ObtenerMenuPerfiles` en `bo/Security/queries.yaml` (`SELECT` puro, `ANY($1::int[])`, `DISTINCT`) y respuesta en inglés `camelCase` (`id, name, route, description, subsystem, menu, icon`).
  - `src/bo/Security/rbac-policy.ts` (T-003): `GET_MY_MENU` en `PERMISOS_BASE` (los perfiles creados por `CREATE_PROFILE` lo reciben).
  - `db/migrations/005_menu_perfil.sql` (T-004): DML idempotente — clase `Menu` bajo `Security`, método `miMenu`/`GET_MY_MENU` y permiso base a los 9 perfiles. **No** siembra navegación.
  - `test/unit/{actions,rbac-policy,menu}.test.ts` y `test/integration/menu.test.ts` (T-005): unit con `Database` falsa; integración con `buildApp` + doble de cache real sobre Neon, sembrando **opciones temporales** (limpiadas) para ejercitar la ruta real del SQL (unión, perfil explícito, `403` ajeno, `400` inválido) y la migración `005` (idempotente, sin DDL, permiso a 9 perfiles).
- **Desviación corregida (T-002):** la query plana `SELECT DISTINCT ... ORDER BY m.orden, o.orden` **fallaba** en PostgreSQL (`for SELECT DISTINCT, ORDER BY expressions must appear in select list`). Se reescribió con una **subconsulta** que incluye `menu_orden`/`opcion_orden` para ordenar y proyecta fuera solo las columnas de la respuesta. La prueba de integración (Neon) fue la que destapó el fallo; la unitaria solo validaba la forma del SQL.
- **Verificación (T-006):** `lint`, `typecheck` y `format` sin advertencias; **110/110** unitarias (21 archivos), **20/20** de contrato y **121/121** de integración (20 archivos, Neon, ADR-0001) en verde; `pnpm run db:migrate` registra `005` (`.migraciones-aplicadas`); build (assets copiados: `dist/bo/{Security,Session,Auditoria}/queries.yaml`) + humo del `dist/` con **cache-service real**: `/healthz` 200, `/readyz` 200, `login` 200, `POST /execute` (`GET_MY_MENU`) 200 con `{ options: [] }`, sin token 401 y `SIGTERM` → `exit 0` en ambos servicios. BD de desarrollo devuelta a su estado (`menu`/`opcion`/`permiso_opcion` = 0, 9 perfiles, sin datos de prueba).
- **Estado:** spec 009 **implementada y verificada**. `GET_MY_MENU` queda operativo (devuelve `[]`). Siguiente: **`009-navegacion-perfiles`** (diseñar y sembrar `menu`/`opcion`/`permiso_opcion` y el backoffice) o el arranque de los microservicios de negocio.

## 2026-11-19 — `cache-service`: log de confirmación de carga del RBAC

- **Motivo (reporte del responsable):** al arrancar con `pnpm run dev`, `cache-service` no mostraba ninguna línea que confirmara que había cargado los métodos/permisos en memoria. No era un fallo: la primera carga ocurre en `src/index.ts` **antes** de escuchar (`store.replace(await buildSnapshot(...))`) y, si fallara, el proceso saldría con código ≠ 0. Faltaba únicamente la **observabilidad**.
- **Cambio (aprobado directamente por el responsable):** tras la primera carga se emite un `info` con los conteos del *snapshot*: `{ actionCount, permissionCount, msg: "RBAC cargado en memoria" }`. Es una línea de log, **sin** cambio de contrato ni de comportamiento (los conteos ya se devolvían en `ReloadPermissions`).
- **Entregado (1 commit):** `src/index.ts` (log tras `store.replace`) + `test/integration/cache.test.ts` (prueba `AC-015`: arranca el proceso con `LOG_LEVEL=info`, captura `stdout` y verifica que los conteos del log coinciden con el *snapshot* real).
- **Verificación:** `lint`, `typecheck` y `format` sin advertencias; **42/42** unitarias, **13/13** de contrato y **12/12** de integración (Neon, ADR-0001) en verde; build + humo del `dist/`: `{"actionCount":15,"permissionCount":47,"msg":"RBAC cargado en memoria"}` y `SIGTERM` → `exit 0`.

## 2026-11-18 — `api-viajes` 010 (motor de ejecución, clientes gRPC y `POST /execute`) implementada y verificada

- **`api-viajes/specs/010-motor-execute/{spec.md,plan.md,tasks.md,data-model.md}` creados y aprobados** (compuertas de Spec, Plan y Tasks). Arranca la **Fase 3** (`agent.md` §7): `api-viajes` como **proyecto pnpm autónomo** (sin workspaces) con su **camino de ejecución** `POST /execute`, replicando el motor de `auth-service` (Art. 1.5, 4.5) pero **sin par de claves JWT propias** y **sin servidor gRPC**.
- **Decisiones aprobadas (Q1–Q7):** (1) se siembra la `action` de verificación `GET_MY_CONTEXT` (`Trips.Contexto.miContexto`, permiso a los 9 perfiles); (2) `AuthClient` con `getJwks`+`getUserContext` (solo `getJwks` cableado); (3) **fallo rápido** si no hay JWKS al arrancar; (4) `CacheClient` **solo lectura** (`resolveAndAuthorize`), sin `CACHE_ADMIN_TOKEN` (Art. 3.7); (5) `/readyz` = BD **y** JWKS; (6) un único `proto:sync` para ambos contratos; (7) **sin auditoría** en `010`.
- **Corrección de alcance por Art. 1.3:** el catálogo RBAC (`subsistema`/`clase`/`metodo`/`permiso_metodo`) **solo lo escribe `auth-service`**; `api-viajes` **no** trae migraciones. La semilla de `GET_MY_CONTEXT` es `auth-service/db/migrations/006_trips_actions.sql` (**solo DML**, idempotente, hacia adelante; Art. 9.5 aprobado).
- **Diseño:** `api-viajes` verifica la firma **localmente** con el JWKS que `auth-service` entrega por gRPC (`GetJwks`, cache + refresco ante `kid` desconocido, Art. 3.2) y autoriza cada `action` en `cache-service` (`ResolveAndAuthorizeAction`, deny by default, falla cerrado `503`, Art. 3.3). `buildApp` **síncrono**; el JWKS se carga en `index.ts` antes de `listen` (fail-fast) y `/readyz` lo refleja. HTTP `:3002`; subsistemas previstos `Trips`/`Fleet`/`Billing`. Sin `yaml`/`loader.ts`/`queries.yaml` (llegan con `011`) y sin `db:migrate`.
- **Entregado (T-001…T-016, un commit por tarea):**
  - Esqueleto pnpm autónomo (`package.json`, `pnpm-lock.yaml`, `tsconfig`, `vitest`, `eslint`, `.env.example`, `scripts/{sync-proto.sh,copy-assets.mjs}`) (T-001); `config/env.ts`, `lib/{context,logger,problem,requestId}.ts`, `errors/ErrorNegocio.ts` (T-002); `database/Database.ts` (T-003).
  - Copias de solo lectura de los contratos: `scripts/sync-proto.sh` + `proto/{auth,cache}.proto` byte a byte (T-004); `grpc/proto.ts` (solo lectura) y `grpc/authProto.ts` (T-005); `grpc/CacheClient.ts` + doble gRPC (T-006); `grpc/AuthClient.ts` + doble con JWKS de prueba (T-007).
  - `security/Security.ts` (motor de reflexión sin cachés RBAC) (T-008); `services/JwtVerifier.ts` (T-009); `dtos/actions.ts` + middlewares `verifyJwt`/`authRbac`/`validate` (T-010); `bo/Trips/Contexto.ts` (T-011); `auth-service/db/migrations/006_trips_actions.sql` + `rbac-trips.test.ts` (T-012); `routes/routes.ts` + `app.ts` (T-013); `index.ts` (T-014).
  - Integración `execute.test.ts` (AC-003…AC-015) y `health.test.ts` (AC-016, AC-018) con **dobles gRPC reales en proceso** sobre Neon (ADR-0001); `smoke.test.ts` (**humo manual** documentado, `RUN_SMOKE=1`) (T-015, T-016).
- **Verificación (T-017):** `lint`, `typecheck` y `format` sin advertencias; **39/39** unitarias (10 archivos), **9/9** de contrato y **17/17** de integración (1 humo omitido, Neon, ADR-0001) en verde; `auth-service/db/migrations/006` aplicada (`pnpm run db:migrate`, `.migraciones-aplicadas` con `006`) — el RBAC debe recargarse en `cache-service` (`ReloadPermissions`/reinicio); build + humo del `dist/`: `/healthz` 200, `/readyz` 200 (BD+JWKS) y `SIGTERM` → `exit 0`.
- **Estado:** spec 010 **implementada y verificada**. `api-viajes` queda con su motor y `POST /execute` operativos; siguen las specs de negocio (`011-zonas`, tablas/BO de viajes/flota/zonas/pagos) y, aparte, `009-navegacion-perfiles` (diferida) y la infraestructura global (Docker/gateway).

## 2026-11-19 — `api-viajes` 011 (zonas, primer `queries.yaml` y migraciones) implementada y verificada

- **`api-viajes/specs/011-zonas/{spec.md,plan.md,tasks.md,data-model.md}` creados y aprobados** (compuertas de Spec, Plan y Tasks). Primera **spec de negocio** de `api-viajes` (Fase 3): sobre el motor de `010` entrega la **primera pieza de datos propia**, la tabla `zona`, con **cuatro `actions`** (`LIST_ZONES`, `CREATE_ZONE`, `EDIT_ZONE`, `SET_ZONE_ACTIVE`) y el **primer `queries.yaml` + `loader.ts`** del servicio.
- **Decisiones aprobadas (Q1–Q6):** (1) alcance **solo `zona`**; (2) ciudad/estado en la respuesta por **`JOIN` directo** (solo `SELECT`) a `ciudad`/`entidad_federal`; (3) migración **propia** de `api-viajes` que añade `activo` + `created_at` + `updated_at` (con `db/schema.dbml` actualizado); (4) `LIST_ZONES` para los **9** perfiles y la administración **solo** para `Superusuario`; (5) las cuatro `actions`; (6) **sin auditoría**. Decisiones de diseño: respuesta de zona **plana** (`cityId/cityName/stateId/stateName`), `EDIT_ZONE` **solo renombra**, `LIST_ZONES` sin filtros devuelve activas e inactivas, `cambiarEstadoZona` **idempotente sin reescribir**, `ExisteOtraZonaConNombre` con **igualdad exacta** (+ `23505` → `409` como red), y **fixture de geografía** en la prueba de integración.
- **Aprobaciones Art. 9.5 (2026-11-19):** alta de las cuatro `actions` en `metodo.action`; `ALTER TABLE zona` (con `db/schema.dbml`); y **lectura** de `ciudad`/`entidad_federal` (solo `SELECT`). **No** se toca `db/init.sql`, `proto/auth.proto`, `proto/cache.proto` ni `constitucion.md`.
- **Frontera (Art. 1.3):** `api-viajes` **solo escribe `zona`**; `ciudad`/`entidad_federal` se leen con `JOIN`; el catálogo RBAC lo siembra **`auth-service`**. La baja de zona es **lógica** (`activo`, Art. 2.4) y `updated_at` es la **marca de agua** para el ETL (Art. 8.1).
- **Entregado (T-001…T-012, un commit por tarea):**
  - `package.json` (+ `yaml@^2.9.1`, + script `db:migrate`), `src/bo/Trips/loader.ts` (copia del patrón de `auth-service`) y `src/bo/Trips/queries.yaml` (8 consultas de `zona` parametrizadas por nombre) (T-001/T-002); `src/bo/Trips/Zona.ts` (BO reflejable: `listarZonas`/`crearZona`/`editarZona`/`cambiarEstadoZona`) (T-003); `src/dtos/actions.ts` (+ 4 esquemas Zod estrictos) (T-004); `queries-escrituras.test.ts` (solo `zona` se escribe) (T-005).
  - `api-viajes/db/migrations/001_zona_campos.sql` (DDL aditivo e idempotente) + `db/schema.dbml` (T-006); `scripts/db-migrate.mjs` + `migrate.test.ts` (T-007); `auth-service/db/migrations/007_zona_actions.sql` (solo DML: clase `Zona`, 4 métodos/acciones, `LIST_ZONES` a los 9, las 3 admin solo a `Superusuario`, con `DELETE` de normalización) + `auth-service/test/integration/rbac-zonas.test.ts` (T-008).
  - `queries.test.ts` (`PREPARE`/`DEALLOCATE` de cada sentencia contra la BD real, cadena directa de Neon) (T-009); `zonas.test.ts` (AC-001…AC-011 con `buildApp` + dobles gRPC reales + fixture temporal de `entidad_federal`/`ciudad` con limpieza) (T-010); `README.md`/`.env.example` + humo ampliado con `LIST_ZONES` (T-011).
- **Desviación corregida (T-003):** la prueba unitaria de `Zona` verificó que `cambiarEstadoZona` **no** reescribe cuando el estado no cambia (idempotencia) y que nunca emite `DELETE`.
- **Verificación (T-012):** `lint`, `typecheck` y `format` sin advertencias en ambos servicios; **66/66** unitarias (13 archivos) y **9/9** de contrato en `api-viajes`; **41/41** de integración (6 archivos; humo omitido) y **110/110** unitarias (21 archivos), **20/20** de contrato y **133/133** de integración (22 archivos) en `auth-service` (Neon, ADR-0001). `pnpm run db:migrate` registra `001` (api-viajes) y `007` (auth-service) en sus `.migraciones-aplicadas`. Build + humo del `dist/`: `dist/bo/Trips/queries.yaml` copiado, `/healthz` 200 y `SIGTERM` → `exit 0`. **Pendiente operativo:** recargar el RBAC en `cache-service` (`ReloadPermissions` o reinicio) para que las 4 `actions` dejen de responder `UNKNOWN_ACTION`.
- **Estado:** spec 011 **implementada y verificada**. Siguen `012` (flota/conductores), `013`/`014` (viaje y su máquina de estados), `015` (pagos), `016` (calificaciones); aparte, `009-navegacion-perfiles` (diferida) y la infraestructura global (Docker/gateway).

## 2026-11-19 — `api-viajes` 012 (flota: conductores y vehículos) implementada y verificada

- **`api-viajes/specs/012-flota/{spec.md,plan.md,tasks.md,data-model.md}` creados y aprobados** (compuertas de Spec, Plan y Tasks). Segunda **spec de negocio** de `api-viajes`: gestión de **flota** — conductores (`conductor`) y vehículos (`vehiculo`) — con **siete `actions`** sobre el motor de `010`.
- **Decisión de arquitectura (Art. 1.2/1.3):** la identidad de `persona`/`usuario` se resuelve **exclusivamente por gRPC** hacia `auth-service`, **nunca** con `SELECT` directo (a diferencia de `ciudad`/`entidad_federal` de `011`, que son catálogo geográfico). El contrato `proto/auth.proto` se **extiende de forma aditiva** (`GetUserContextResponse` gana `personaId`/`fullName`; nuevo RPC en lote `GetPersonasContext`).
- **Decisiones aprobadas (Q1–Q5):** (1) nuevo subsistema RBAC **`Fleet`** con clases `Conductor` y `Vehiculo`; (2) vínculo de identidad por gRPC; (3) migración propia de `api-viajes` que añade `vehiculo.activo` (baja lógica, Art. 2.4); (4) las **7 actions** — `LIST_DRIVERS` (4 perfiles: `Superusuario`/`OperadorFlota`/`Soporte`/`Auditor`) y `CREATE_DRIVER`/`EDIT_DRIVER`/`SET_DRIVER_ACTIVE`/`CREATE_VEHICLE`/`EDIT_VEHICLE`/`SET_VEHICLE_ACTIVE` (2 perfiles: `Superusuario`/`OperadorFlota`), sin autoservicio del `Conductor`; (5) **sin auditoría**.
- **Aprobaciones Art. 9.5 (2026-11-19):** cambio aditivo de `proto/auth.proto`; `ALTER TABLE vehiculo` (+ `db/schema.dbml`); y alta de las 7 `actions` en `metodo.action`. **No** se toca `db/init.sql`, `proto/cache.proto` ni `constitucion.md`.
- **Frontera (Art. 1.3):** `api-viajes` **solo escribe `conductor`/`vehiculo`**; lee la identidad por gRPC y el catálogo RBAC lo siembra **`auth-service`**. La baja es **lógica** (`activo`) e **idempotente sin reescribir**; `conductor`/`vehiculo` tienen `updated_at` como **marca de agua** del ETL (Art. 8.1). La relación conductor↔vehículo es **1:1** y la `placa` es **única**.
- **Entregado (T-001…T-016, un commit por tarea):**
  - `auth-service`: `proto/auth.proto` ampliado + `src/grpc/authProto.ts` (T-001); `bo/Session/Usuario.obtenerContextos(personaIds)` en lote + `ObtenerContextosPersonas` + handler `GetPersonasContext` (T-002). `api-viajes`: copia del proto sincronizada + `AuthClient.getPersonasContext` + doble gRPC con índice por `personaId` (T-003).
  - `src/bo/Fleet/loader.ts` (T-004); `src/bo/Fleet/queries.yaml` (**13** consultas, `LEFT JOIN vehiculo`, sin `SELECT` a `persona`/`usuario`) (T-005); puerto de identidad `src/lib/identity.ts` cableado en `app.ts` (T-006); BO `Fleet.Conductor` (T-007) y `Fleet.Vehiculo` + `Fleet/vehicle.ts` (traducción `CAR|MOTORCYCLE|PICKUP` ⇄ `CARRO|MOTO|CAMIONETA`) (T-008).
  - 7 esquemas Zod estrictos en `src/dtos/actions.ts` (T-009); `queries-escrituras.test.ts` (solo `conductor`/`vehiculo`, ninguna lectura a `persona`/`usuario`) (T-010); `api-viajes/db/migrations/002_vehiculo_activo.sql` + `db/schema.dbml` (T-011); `auth-service/db/migrations/008_fleet_actions.sql` (subsistema `Fleet`, 2 clases, 7 métodos, permisos 4/2) (T-012).
  - `queries.test.ts` ampliado (`PREPARE`/`DEALLOCATE` de las 13 sentencias de `Fleet` sobre la cadena directa de Neon, transacción revertida) (T-013); `flota.test.ts` (AC-001…AC-016 con `buildApp` + dobles gRPC reales + fixture temporal de geografía/`persona` con limpieza `vehiculo → conductor → persona → ciudad → estado`) (T-014); `grpc-auth.test.ts` ampliado (`GetPersonasContext` real en lote + ausente `found=false`, AC-019) (T-015); `README.md`/`.env.example` + humo ampliado con `LIST_DRIVERS` (T-016).
- **Desviaciones menores:** la sincronización de la copia de `auth.proto` en `api-viajes` se adelantó a T-001 (para no dejar el árbol con pruebas en rojo); el conteo real del catálogo `Fleet` es de **13** consultas (FR-002 ofrece `ListarVehiculosPorConductor` **o** el `LEFT JOIN`; el plan eligió el `LEFT JOIN`), cifra corregida en `plan.md`/`tasks.md`/`data-model.md`.
- **Verificación (T-017):** `lint`, `typecheck` y `format` sin advertencias en ambos servicios; **117/117** unitarias (16 archivos), **10/10** de contrato y **73/73** de integración (3 de humo omitidas; 8 archivos, Neon, ADR-0001) en `api-viajes`; **115/115** unitarias (22 archivos), **22/22** de contrato y **140/140** de integración (23 archivos) en `auth-service`. `pnpm run db:migrate` registra `002` (api-viajes) y `008` (auth-service). Build + humo del `dist/` (`dist/bo/Fleet/queries.yaml` copiado): `/healthz` 200, `/readyz` 200 (BD+JWKS) y `SIGTERM` → `exit 0` en ambos servicios. **Pendiente operativo:** recargar el RBAC en `cache-service` (`ReloadPermissions` o reinicio) para que las 7 `actions` de flota dejen de responder `UNKNOWN_ACTION`.
- **Impacto en DW (Art. 8.1):** `vehiculo.activo` (baja lógica) y `updated_at` en `conductor`/`vehiculo` (marca de agua) hacen extraíbles ambas tablas de forma incremental; dimensiones sugeridas `dim_conductor`/`dim_vehiculo` (Fase 5, `etl-worker`). `012` **no** define máquinas de estado: sin homologación (Art. 8.2).
- **Estado:** spec 012 **implementada y verificada**. Siguen `013`/`014` (viaje y su máquina de estados), `015` (pagos), `016` (calificaciones); aparte, `009-navegacion-perfiles` (diferida) y la infraestructura global (Docker/gateway).

## 2026-11-21 — Recarga del RBAC en `cache-service` (pendiente de 011/012 cerrado)

- **Acción operativa (sin cambio de código):** arranque temporal de `cache-service` contra la BD de **desarrollo** y llamada a `ReloadPermissions` con la credencial interna (`x-cache-token`). Resultado: **`actionCount = 27`, `permissionCount = 84`**.
- **Verificación:** las **11** `actions` de zona y flota (`LIST_ZONES`, `CREATE_ZONE`, `EDIT_ZONE`, `SET_ZONE_ACTIVE`, `LIST_DRIVERS`, `CREATE_DRIVER`, `EDIT_DRIVER`, `SET_DRIVER_ACTIVE`, `CREATE_VEHICLE`, `EDIT_VEHICLE`, `SET_VEHICLE_ACTIVE`) resuelven `reason = OK` para sus perfiles (matriz real leída de `public.permiso_metodo`). Ya no responden `UNKNOWN_ACTION` → `403`. El servicio temporal se detuvo tras la comprobación.

## 2026-11-21 — Compuerta de Spec de `013-solicitud-viaje` abierta

- **`api-viajes/specs/013-solicitud-viaje/{spec.md,plan.md,tasks.md,data-model.md}` creados** (borradores, `api-viajes/specs/` es gitignored; el registro versionado es esta entrada). Tercera spec de negocio de `api-viajes`, Fase 3.
- **Alcance propuesto:** `REQUEST_TRIP`, `LIST_MY_TRIPS`, `GET_TRIP` y `CANCEL_TRIP` sobre `Trips.Viaje`; tarifa determinista en código (`bo/Trips/tarifa.ts`); máquina de estados en `bo/Trips/estados.ts` (declara las 4 transiciones, ejecuta solo `SOLICITADO → CANCELADO` por pasajero); 7 sentencias nuevas en `Trips/queries.yaml` (8 → 15). `014` activará asignación/inicio/fin/cancelación por conductor/sistema y WebSocket.
- **Decisiones propuestas (Q1–Q8, pendientes de aprobación):** máquina parcial en `013`; catálogo de tarifas en código (sin tabla nueva); demanda por bandas (1.00/1.10/1.25/1.50); `distanciaKm` enviada por el front; solo viajes propios (`Pasajero`/`Superusuario`); tres monedas desde `013` sin `tasa_cambio`; cancelación del pasajero incluida; estados homologados `REQUESTED|IN_PROGRESS|COMPLETED|CANCELLED` y motivos `PASSENGER|DRIVER|SYSTEM|NONE`.
- **Aprobación Art. 9.5 solicitada:** migración DML `auth-service/db/migrations/009_trip_actions.sql` (clase `Viaje` + 4 `actions` + 8 permisos). **Sin** cambio de esquema, de `db/init.sql`, de `db/schema.dbml` ni de `.proto`. Los checkboxes de `tasks.md` quedan sin marcar (convención).
- **Impacto en DW (Art. 8.2):** `013` sí define estados; entrega el mapeo propuesto al estado homologado y los motivos de cancelación para `etl-worker` (Fase 5). `updated_at` de `viaje` es la marca de agua (Art. 8.1) y la cancelación es `UPDATE`, nunca `DELETE` (Art. 2.4).

## 2026-11-21 — Diagrama de arquitectura versionado (`archify/`)

- **Entregable:** `archify/vicerides-backend-architecture.{json,html}` + evidencias de `visual-check`, con `archify/README.md` de convenciones. Diagrama `architecture`, `quality_profile: showcase`, título «ViceRides Backend — arquitectura de microservicios», 3 vistas, 9 componentes, 12 relaciones, 4 cards y 1 límite `superapp_net`; `viewBox 1200×500`.
- **Validación:** `validate --quality showcase` → ok, 0 errores y 0 advertencias; `deliver` → 9/9 comprobaciones, composición `showcase: pass`, sha256 `28f787784cad`; `visual-check` → `status: pass` en 1440×900, 1600×1000, 1920×1080 y 2048×1320 (light/dark).
- **Convención:** `archify/tmp/` ignorada (raíz `.gitignore` con `archify/tmp/*` + `!archify/tmp/.gitkeep`); la fuente JSON se edita a mano, el HTML es generado y no se toca. Skill `archify` instalada `2.17.0-dev.1` (última `3.2.0`, aviso de actualización mostrado al responsable; decide él).

## 2026-11-21 — Implementación de `013-solicitud-viaje` y recarga del RBAC

- **Código (T-001…T-009):** máquina de estados y mapeo al DW (`estados.ts`), catálogo determinista de tarifas (`tarifa.ts`), catálogo de `Trips` ampliado de 8 a 15 sentencias, 4 esquemas Zod, BO `Trips.Viaje` con `solicitarViaje`/`listarMisViajes`/`obtenerViaje`/`cancelarViaje` (baja lógica, sin `DELETE`) y migración DML `auth-service/db/migrations/009_trip_actions.sql` (clase `Viaje`, 4 actions, 8 permisos `Pasajero`/`Superusuario`; sin DDL).
- **`pnpm run db:migrate` en `auth-service`:** `009_trip_actions.sql` aplicada en la BD de desarrollo (Neon, ADR-0001); `.migraciones-aplicadas` queda con `001`…`009`.
- **Recarga del RBAC (T-012, sin cambio de código):** arranque temporal de `cache-service` contra la BD de desarrollo y `ReloadPermissions` con la credencial interna (`x-cache-token`). Resultado: **`actionCount = 31`, `permissionCount = 92`** (antes 27/84). Las 4 actions de viaje (`REQUEST_TRIP`, `LIST_MY_TRIPS`, `GET_TRIP`, `CANCEL_TRIP`) resuelven `reason = OK` para la unión de `Pasajero`/`Superusuario`; ya no responden `UNKNOWN_ACTION`. El servicio temporal se detuvo tras la comprobación.

## 2026-11-21 — Cierre y verificación de `013-solicitud-viaje` (T-010…T-014)

- **T-010:** `test/integration/queries.test.ts` valida las **15** sentencias de `Trips/queries.yaml` contra Neon con `PREPARE`/`DEALLOCATE` en transacción revertida (ADR-0001).
- **T-011:** `test/integration/viaje.test.ts` cubre **AC-001…AC-013 y AC-015** (12/12) con `buildApp` + dobles gRPC reales en proceso y BD de desarrollo: alta y tarifa, bandas de demanda, zonas inexistentes/inactivas, validación Zod, viaje activo duplicado, paginación/aislamiento por `sub`, detalle ajeno `404`, cancelación por `UPDATE` (sin `DELETE`), estados no cancelables `409` y perfil sin permiso `403` sin ejecutar el BO. Las fixtures (persona/usuario/zona/ciudad/estado) se limpian al terminar; `api-viajes` sigue sin escribir identidad ni RBAC (Art. 1.3).
- **Corrección detectada por la integración:** las fixtures de `usuario` deben insertar el `id` explícito porque el `sub` del JWT es esa PK (Art. 3.2); los datos sobrantes de la primera ejecución se retiraron de la BD de desarrollo.
- **T-013:** `README.md` (gitignored) documenta las 4 `actions`, la tarifa determinista, la baja lógica, la migración `009_trip_actions.sql` y la recarga en `cache-service`; el humo manual (`RUN_SMOKE=1`) amplía su recorrido con `REQUEST_TRIP`/`CANCEL_TRIP` y cancela primero solicitudes propias previas para ser repetible.
- **Verificación final (T-014):** `lint`, `typecheck` y `format` sin advertencias en `api-viajes` y `auth-service`. En `api-viajes`: **151/151** unitarias (19 archivos), **10/10** de contrato, **93/93** de integración ejecutadas (**4** del humo manual omitidas), build con `dist/bo/Trips/queries.yaml` (15 sentencias), `/healthz` 200, `/readyz` 200 (BD+JWKS) y `SIGTERM` → `exit 0`. En `auth-service` (por la migración `009`): **115/115** unitarias, **22/22** de contrato y **145/145** de integración, con build correcto.
- **Estado:** spec 013 **implementada y verificada**, con un commit por tarea (`feat(viajes): … [T-001…T-008]`, `feat(auth): … [T-009]`, `test(viajes): … [T-010/T-011]`, `docs: … [T-012]`, `docs(viajes): … [T-013]`, cierre `docs: … [T-014]`). Sigue `014` (asignación/inicio/fin/cancelación por conductor/sistema y WebSocket); aparte, `009-navegacion-perfiles` (diferida) y la infraestructura global (Docker/gateway).

## 2026-11-21 — Compuerta de Spec de `014-ciclo-viaje-ws` aprobada

- **`api-viajes/specs/014-ciclo-viaje-ws/spec.md` creado y aprobado** (`api-viajes/specs/` es gitignored; el registro versionado es esta entrada). Cuarta spec de negocio de `api-viajes`, Fase 3. El responsable respondió todas las preguntas abiertas (Q1–Q10 y las tres derivadas del auto-dispatch), con lo que la **compuerta de Spec queda aprobada**; siguen las compuertas de Plan y Tasks (`agent.md` §2) antes de escribir código de producción.
- **Alcance aprobado:** **cinco** `actions` nuevas sobre `Trips.Viaje` (`LIST_MY_DRIVER_TRIPS`, `START_TRIP`, `END_TRIP`, `CANCEL_TRIP_BY_DRIVER`, `CANCEL_TRIP_BY_SYSTEM`); `ASSIGN_DRIVER` se descarta porque la asignación pasa a ser interna de `REQUEST_TRIP`. Transiciones atómicas reutilizando `bo/Trips/estados.ts`, identidad del conductor por gRPC (`GetUserContext` → `personaId` → `conductor.persona_id`, sin SQL a `persona`/`usuario`), compatibilidad categoría↔vehículo de `013` y eventos WS posteriores a la escritura. `queries.yaml` pasa de 15 a 25 sentencias.
- **Decisiones aprobadas (D1–D9 en la spec):** auto-dispatch **al solicitar** (sin reasignación, sin `DISPATCH_TRIP`, sin worker); cercanía = **misma ciudad** de la zona de origen, resuelta con un campo aditivo `PersonaContext.ciudadId` en `proto/auth.proto` (sin geolocalización ni DDL); la asignación mantiene `SOLICITADO` y llena `fecha_asignacion`, `START_TRIP` cambia a `EN_CURSO`; matriz RBAC con `Conductor`/`Superusuario` en sus acciones y `Soporte` en cancelación por sistema; `LIST_MY_DRIVER_TRIPS` incluido; WS en `/ws/viajes` con JWT en `Sec-WebSocket-Protocol`, salas por identidad y `@fastify/websocket` como dependencia nueva; `reason` solo en el evento, sin mutar `conductor.disponible`; guarda de estado en el `WHERE` con `409` en carrera.
- **Aprobación Art. 9.5 concedida (2026-11-21):** DML `auth-service/db/migrations/010_cycle_trip_actions.sql` (5 actions y su matriz), campo `PersonaContext.ciudadId = 7` en `proto/auth.proto` (con copia sincronizada y pruebas de contrato) y dependencia WS. **Sin** DDL, sin cambios en `db/init.sql`, `db/schema.dbml`, `constitucion.md`, `001_security_actions.sql` ni `proto/cache.proto`.
- **Impacto en DW (Art. 8.1/8.2):** sin estados nuevos; se activan los motivos `DRIVER`/`SYSTEM` ya mapeados en `013`; `updated_at` sigue siendo la marca de agua y las cancelaciones siguen siendo `UPDATE` (Art. 2.4).
- **Operativo:** `.gitignore` de la raíz ignora `.vscode/` (ajustes locales del editor; no se versionan ni se borran).

## 2026-11-21 — Compuerta de Plan de `014-ciclo-viaje-ws` abierta (borrador)

- **Documentos creados** (`api-viajes/specs/014-ciclo-viaje-ws/`, gitignored): `plan.md`, `data-model.md` y `contracts/{http-actions,ws-events,grpc-persona-context}.md`. **Compuerta de Plan pendiente de aprobación**: no se ha escrito `tasks.md` ni código de producción (`agent.md` §2).
- **Diseño técnico:** el catálogo `Trips/queries.yaml` pasa de 15 a 25 sentencias (10 nuevas: búsqueda de candidatos, asignación con guarda, propiedad del conductor, listado/conteo, inicio, fin y cancelación por motivo). `Viaje` gana cinco métodos en el prototipo y un dispatch privado; la máquina `estados.ts` **ya cubre todas las transiciones** de `014`, por lo que no se modifica. Auto-dispatch determinista sin N+1 (una consulta SQL + un `GetPersonasContext` por lote, desempate por calificación/antigüedad/id), `LIMIT 50`, sin reintento.
- **Degradación del dispatch:** si no hay candidato o el gRPC de flota falla, `REQUEST_TRIP` responde 200 con `driverId = null` y un `warn` con `requestId`; el alta no se revierte (el dispatch es best-effort, la identidad del pasajero sigue siendo fail-fast como en `010`).
- **WS:** `@fastify/websocket` ^11.2.0 como única dependencia nueva; ruta `/ws/viajes`, token en `Sec-WebSocket-Protocol`, revocación con la action existente `GET_MY_CONTEXT` (sin action nueva), salas `user:`/`driver:`/`trip:`, envelope `{ event, tripId, data, at, requestId }`, cierre 1008/1001, `preClose` para `SIGTERM → 0`, `injectWS` en pruebas.
- **Contratos y migraciones:** DML `010_cycle_trip_actions.sql` (5 actions, **11** permisos) y campo aditivo `PersonaContext.ciudadId = 7` con copia sincronizada. Sin DDL, sin `db/init.sql`, sin `db/schema.dbml`, sin `proto/cache.proto` y sin tocar `cache-service`.
- **Documentación consultada:** Context7 `/fastify/fastify-websocket` (v11.2.0) para registro con `websocket: true`, autenticación en `preValidation`, `handleProtocols`, `preClose` y `injectWS`.

## 2026-11-21 — Compuerta de Plan de `014-ciclo-viaje-ws` aprobada

- El responsable aprobó `plan.md`, `data-model.md` y los tres contratos sin cambios. Confirmó además dos decisiones de detalle: **si el gRPC de flota falla durante el dispatch, `REQUEST_TRIP` responde 200 con `driverId = null` y un `warn` con `requestId`** (best-effort, sin revertir el alta), y el candidato a evaluar se limita a **50** (`LIMIT 50`, orden determinista).
- Siguiente compuerta: **`tasks.md`** (pendiente). Aún no se escribe código de producción ni se instalan dependencias (`agent.md` §2).

## 2026-11-21 — Compuerta de Tasks de `014-ciclo-viaje-ws` abierta (borrador)

- **`api-viajes/specs/014-ciclo-viaje-ws/tasks.md` creado** (gitignored): 18 tareas en 5 fases (A contrato/SQL/DTOs, B BO y eventos, C WS, D RBAC e integración, E documentación y cierre), checkboxes **sin marcar**, una tarea = un commit y prueba primero. **Compuerta de Tasks pendiente de aprobación**: aún no se escribe código de producción ni se instala `@fastify/websocket` (`agent.md` §2).
- **Orden:** T-001 `ciudadId` en `auth-service` → T-002 `proto:sync` → T-003 SQL 25 sentencias / T-004 DTOs / T-005 escrituras propias → T-006 bus de eventos → T-007 auto-dispatch → T-008 listado del conductor → T-009 inicio/fin → T-010 cancelaciones → T-011 plugin WS → T-012 ruta WS → T-013 DML `010` → T-014 SQL real → T-015 ciclo completo con WS → T-016 recarga RBAC → T-017 docs/humo → T-018 cierre. Definition of Done cubre AC-001…AC-022.

## 2026-11-21 — Compuerta de Tasks de `014-ciclo-viaje-ws` aprobada

- El responsable aprobó `tasks.md` sin cambios. Se inicia la implementación por **T-001**, con prueba primero y un commit por tarea; los checkboxes se marcan solo al completar cada tarea. Compuertas de Spec, Plan y Tasks completadas (`agent.md` §2).

## 2026-11-21 — T-016: recarga del RBAC de `014` en `cache-service`

- Tras la DML `010` (T-013) se arrancó `cache-service` de forma temporal contra la BD de **desarrollo** (Neon) y se llamó `ReloadPermissions({})` con la credencial interna `x-cache-token` (sin cambios de código ni de `proto/cache.proto`). Resultado: **`actionCount = 36`, `permissionCount = 103`** (antes 31/92).
- Las 5 actions nuevas resuelven `reason = OK` para sus 11 combinaciones de perfil aprobadas (4×2 y `CANCEL_TRIP_BY_SYSTEM`×3). `CANCEL_TRIP_BY_SYSTEM` con `Conductor` devuelve `FORBIDDEN`, confirmando AC-011. El servicio temporal se detuvo con `SIGTERM → exit 0`.

## 2026-11-21 — Cierre y verificación de `014-ciclo-viaje-ws` (T-017…T-018)

- **T-017:** `README.md` documenta las 5 actions, el auto-dispatch por ciudad (best-effort, `LIMIT 50`, una consulta + un `GetPersonasContext` por lote), el WS con JWT en subprotocolo y salas `user:`/`driver:`, el campo aditivo `ciudadId`, la DML `010` y su recarga. El humo manual (`RUN_SMOKE=1`) añade `CANCEL_TRIP_BY_SYSTEM` y, con `SMOKE_DRIVER_IDENTIFIER`/`SMOKE_DRIVER_PASSWORD`, `LIST_MY_DRIVER_TRIPS` + `START_TRIP` + `END_TRIP`; cancela al terminar los viajes que crea (baja lógica, sin `DELETE`).
- **T-018:** verificación limpia en **`api-viajes`** (format, lint, `tsc --noEmit`, build, 189 unitarias, 17 contratos, 111 integración/6 omitidas del humo manual) y **`auth-service`** (format, lint, `tsc --noEmit`, build, 115 unitarias, 22 contratos, 150 integración). `dist/bo/Trips/queries.yaml` conserva **25** sentencias y los `.proto` copiados tienen el mismo SHA-256 que sus dueños (`auth.proto` con `ciudadId`, `cache.proto` intacto).
- **Arquitectura confirmada:** sin diff en `db/init.sql`, `db/schema.dbml`, `constitucion.md`, `001_security_actions.sql`, `cache-service` ni `proto/cache.proto` desde el commit base de `014`. No existen `ASSIGN_DRIVER`, `DISPATCH_TRIP` ni action de suscripción. `api-viajes` solo escribe `viaje`; el `reason` de sistema no se persiste y `updated_at` avanza en cada transición.
- **Humo del `dist/`:** arranque de los tres servicios construidos contra Neon de desarrollo con puertos efímeros; `/healthz` y `/readyz` → 200, WebSocket `/ws/viajes` autenticado con JWT real de `auth-service` → `open`, `SIGTERM` → **exit 0**. Servicios temporales detenidos al terminar.
- **Definition of Done:** AC-001…AC-022 cubiertos por pruebas unitarias, de contrato, de integración (Neon + dobles gRPC + WS real) y por la comprobación operativa del binario. Spec `014` cerrada; todos los checkboxes de `tasks.md` marcados.

## 2026-11-22 — Compuerta de Spec de `015-pagos` abierta (borrador)

- Corregido el duplicado accidental de la entrada de T-016 en esta bitácora (una sola línea de recarga RBAC 31→36/92→103).
- **`api-viajes/specs/015-pagos/spec.md` creado** (gitignored; registro versionado en esta entrada). Siguiente spec de la Fase 3 según `agent.md` §7. **Compuerta de Spec pendiente de aprobación**: no se han escrito `plan.md`, `tasks.md` ni código.
- **Alcance propuesto:** registrar, consultar y reintentar pagos de viaje sobre la tabla existente `pago_viaje` (ya en `db/init.sql` y `db/schema.dbml`, con índices únicos de aprobado y referencia). Sin DDL, sin cambios de `.proto` y sin tocar `db/init.sql`/`db/schema.dbml`. La semilla RBAC sería una DML nueva de `auth-service` (`011_payment_actions.sql`, previa aprobación Art. 9.5) y exigiría recarga en `cache-service`.
- **Preguntas de la compuerta (abiertas):** proveedor de pago (pasarela externa vs. registro local simulado), semántica de `Idempotency-Key` (Art. 4.2) con un esquema que no tiene columna dedicada, política de reintentos tras `RECHAZADO`, obligatoriedad de `tasa_cambio` para `VES` y de `referencia` salvo `EFECTIVO`, y mapeo al DW de `PENDIENTE|APROBADO|RECHAZADO`.

## 2026-11-22 — Compuerta de Spec de `015-pagos` aprobada (con DDL)

- El responsable aprobó la spec con estas decisiones: **sin pasarela externa** (`CREATE_PAYMENT` → `PENDIENTE`, cierre manual con `CONFIRM_PAYMENT`/`REJECT_PAYMENT`), **reintentos con nueva fila** tras `RECHAZADO`, **5 actions** (`CREATE_PAYMENT`, `LIST_MY_PAYMENTS`, `GET_PAYMENT`, `CONFIRM_PAYMENT`, `REJECT_PAYMENT`) con DML `auth-service/db/migrations/011_payment_actions.sql`, **sin eventos WS** y estados homologados `PENDING|APPROVED|REJECTED`.
- **Art. 9.5 aprobado expresamente para DDL en `api-viajes`:** nueva migración `db/migrations/003_pago_idempotency.sql` que añade `pago_viaje.idempotency_key varchar(64)` y el índice único `uq_pago_idempotency`. `referencia` deja de transportar la idempotencia y recupera su significado de negocio/PSP. Siguen intactos `db/init.sql`, `db/schema.dbml`, `constitucion.md` y los `.proto`.
- Siguiente compuerta: **Plan** (`plan.md`, `data-model.md` y contratos). Aún no se escribe `tasks.md` ni código de producción (`agent.md` §2).

## 2026-11-22 — Compuerta de Plan de `015-pagos` abierta (borrador)

- Creados los artefactos de Plan (gitignored, bajo `api-viajes/specs/015-pagos/`): `plan.md`, `data-model.md`, `contracts/http-actions.md` y `contracts/db-migration.md`. **Compuerta de Plan pendiente de aprobación**: no se han escrito `tasks.md` ni código de producción.
- **Diseño:** ampliar `Trips` con el BO `Pago` (5 actions) y 7 consultas nuevas en `Trips/queries.yaml` (25 → 32); máquina pura `estados-pago.ts` con mapeo DW `PENDING|APPROVED|REJECTED`; idempotencia resuelta en BD por `uq_pago_idempotency` con relectura en `23505`; cierre manual sin pasarela y sin eventos WS.
- **Migraciones:** DDL `api-viajes/db/migrations/003_pago_idempotency.sql` (columna `idempotency_key varchar(64)` + índice único parcial, reentrante) y DML `auth-service/db/migrations/011_payment_actions.sql` (5 actions / 12 permisos; 36 → 41 actions y 103 → 115 permisos). Sin cambios en `db/init.sql`, `db/schema.dbml`, `.proto` ni `cache-service`.
- **Decisión del Plan:** se mantiene la unión cerrada de `ErrorCode` (como en `013`/`014`); los tokens específicos de pago viajan en el `detail` de RFC 9457 con `code` genérico (`CONFLICT`/`BAD_REQUEST`), por lo que `ErrorNegocio.ts` y `problem.ts` no cambian. Importes y tasa como cadenas decimales (NFR-001).

## 2026-11-22 — Compuertas de Plan y Tasks de `015-pagos` aprobadas

- El responsable aprobó el Plan y la decisión de `ErrorCode` (tokens en `detail`, sin miembros nuevos). `plan.md`, `data-model.md` y `contracts/` quedan marcados como aprobados.
- **`api-viajes/specs/015-pagos/tasks.md` creado** (gitignored): 14 tareas **T-019…T-032**, todas sin marcar, en 4 fases (A migración/catálogo/estado/HTTP, B BO `Pago`, C RBAC+integración, D documentación y cierre). Regla de un commit por tarea, prueba primero por `AC-xxx` y methods del BO en el prototipo.
- Áncoras de ejecución: T-019 DDL `003`, T-020 catálogo a 32 sentencias, T-024 `crearPago`, T-027 DML `011`, T-030 recarga a 41/115, T-032 cierre. Aún no se ha escrito código de producción: siguiente paso es T-019, empezando por la prueba que falla.

## 2026-11-22 — T-019: migración DDL de idempotencia de pagos

- **Prueba primero:** `api-viajes/test/integration/migracion-pago.test.ts` (nuevo) falló con `ENOENT` al no existir la migración; tras crearla, **5/5** pruebas pasan contra Neon de desarrollo (ADR-0001).
- **Código:** `api-viajes/db/migrations/003_pago_idempotency.sql` añade `pago_viaje.idempotency_key varchar(64)` (nullable para el histórico) y el índice único parcial `uq_pago_idempotency`. DDL aditivo, reentrante y solo hacia adelante; no toca `db/init.sql`, `db/schema.dbml` ni `.proto` (Art. 9.5 aprobado).
- **Verificación:** `pnpm run db:migrate` aplicó `003` y lo registró en `.migraciones-aplicadas` (gitignored); reejecutar la migración no falla y las filas históricas siguen legibles. `format`, `lint` y `typecheck` limpios en `api-viajes`. Siguiente tarea: T-020 (catálogo a 32 sentencias).

## 2026-11-22 — T-019B: corrección del índice de idempotencia (reintentos)

- **Compuerta:** el responsable aprobó el 2026-11-22 una migración DDL nueva
  (Art. 9.5) al detectar que `003` creó `uq_pago_idempotency … WHERE
  idempotency_key IS NOT NULL`, incompatible con Q3/AC-013 (reintento con la
  misma clave tras `RECHAZADO` debía insertar una fila nueva). No se edita la
  `003` ya aplicada; se registra `T-019B` en `tasks.md` y se actualizan
  `spec.md`, `plan.md`, `data-model.md` y `contracts/db-migration.md`.
- **Prueba primero:** `api-viajes/test/integration/migracion-pago-reintentos.test.ts`
  (nuevo) falló con `ENOENT`; tras crear la migración, **4/4** pruebas pasan
  contra Neon de desarrollo (ADR-0001).
- **Código:** `api-viajes/db/migrations/004_pago_idempotency_retry.sql` recrea
  solo el índice como `WHERE idempotency_key IS NOT NULL AND estado_pago <>
  'RECHAZADO'`. Sin `ALTER TABLE`, `DELETE` ni cambios de datos. `pnpm run
  db:migrate` la aplicó y la registró en `.migraciones-aplicadas` (gitignored);
  reejecutarla no falla.

## 2026-11-22 — T-020: catálogo SQL de pagos (25 → 32 sentencias)

- **Prueba primero:** se ampliaron `test/unit/loader.test.ts` y `test/unit/queries-escrituras.test.ts`; el loader falló en rojo al no existir las 7 consultas nuevas y la prueba de escrituras detectó que `pago_viaje` aún no estaba en la lista blanca de tablas propias.
- **Código:** `src/bo/Trips/queries.yaml` pasa de 25 a 32 sentencias: `ObtenerViajeParaPago`, `ObtenerPagoPorIdempotencia`, `InsertarPago`, `ObtenerPagoPorId`, `ListarPagosPasajero`, `ContarPagosPasajero` y `ActualizarPagoEstado`. Todas parametrizadas, filtran por propietario (o `NULL` para Superusuario), usan casts de enum/numéricos, avanzan `updated_at` y jamás borran filas (Art. 2.5, 8.1, 9.5).
- **Verificación:** 191/191 pruebas unitarias, 45 compilaciones SQL contra Neon de desarrollo y `format`/`lint`/`typecheck` limpios. Siguiente tarea: T-021 (máquina de estados de pago).

## 2026-11-22 — T-021: máquina de estados de pago

- **Prueba primero:** `api-viajes/test/unit/estados-pago.test.ts` (nuevo) falló con `Cannot find module` al no existir el módulo; tras crearlo, **7/7** pruebas pasan.
- **Código:** `api-viajes/src/bo/Trips/estados-pago.ts` declara `ESTADOS_PAGO`, `TRANSICIONES_PAGO`, `puedeTransitar` y `ESTADO_PAGO_DW`. `PENDIENTE → APROBADO|RECHAZADO`; ambos terminales (sin reembolsos), el reintento tras `RECHAZADO` es una fila nueva (FR-003), y el mapeo DW es `PENDING|APPROVED|REJECTED` (AC-019). Módulo puro e inmutable.
- **Verificación:** 198/198 pruebas unitarias y `format`/`lint`/`typecheck` limpios en `api-viajes`. Siguiente tarea: T-022 (esquemas Zod de las cinco actions).

## 2026-11-22 — T-022: esquemas Zod de las cinco actions de pago

- **Prueba primero:** `test/unit/actions.test.ts` (ampliado) falló en 8 pruebas: las 5 actions nuevas no estaban registradas en `schemaFor`.
- **Código:** `src/dtos/actions.ts` registra `CREATE_PAYMENT` (uuid, method enum, currency opcional, `tasaCambio` decimal como cadena, `referencia` 1…60, `refine` de referencia salvo `EFECTIVO` y de tasa para `VES`), `LIST_MY_PAYMENTS` (defaults 1/20, topes 1000/100), `GET_PAYMENT`, `CONFIRM_PAYMENT` y `REJECT_PAYMENT` (`reason?` ≤ 200), todos `z.strictObject`. `ErrorCode`/`problem.ts` intactos: los tokens `REFERENCIA_REQUERIDA` y `TASA_CAMBIO_REQUERIDA` viajan como mensajes Zod.
- **Verificación:** 206/206 pruebas unitarias y `format`/`lint`/`typecheck` limpios. Siguiente tarea: T-023 (cabecera `Idempotency-Key` en el pipeline HTTP).

## 2026-11-22 — T-023: cabecera `Idempotency-Key` en el pipeline HTTP

- **Prueba primero:** `test/unit/idempotency.test.ts` (nuevo) falló con `Cannot find module` al no existir el middleware; tras crearlo, **6/6** pruebas pasan.
- **Código:** `src/middlewares/idempotency.ts` exige la cabecera solo en `CREATE_PAYMENT` (`[A-Za-z0-9._:-]{16,64}`), valida el formato si viene en otras actions y reemplaza `request.userContext` con una copia que incluye `idempotencyKey` (nuevo campo opcional en `src/lib/context.ts`). `routes.ts` inserta el hook entre `authRbac` y `validate`. `ErrorCode` y `problem.ts` intactos: `PAYMENT_IDEMPOTENCY_REQUIRED`/`_INVALID` viajan en el `detail` del `400 BAD_REQUEST`.
- **Verificación:** 212/212 pruebas unitarias, 11/11 de integración de `/execute`, y `format`/`lint`/`typecheck` limpios. Siguiente tarea: T-024 (`crearPago` en el BO `Trips.Pago`).

## 2026-11-22 — T-024: `crearPago` en el BO `Trips.Pago`

- **Prueba primero:** `test/unit/pago.test.ts` (nuevo) falló con `Cannot find module`; tras crear el BO, **12/12** pruebas unitarias pasan (ciclo feliz, VES, viaje ajeno 404, estado inválido, moneda distinta, idempotencia, payload en conflicto, carrera `23505`, referencia duplicada, reintento tras `RECHAZADO` y contexto sin clave).
- **Código:** `src/bo/Trips/Pago.ts` (BO reflejable, constructor `(db, userContext)`, métodos en el prototipo, Art. 4.5) implementa `crearPago` en una sola transacción: comprueba propiedad (`ObtenerViajePorId` → 404), estado `COMPLETADO` (`ObtenerViajeParaPago` → 409 `INVALID_TRIP_STATE`), copia importe/moneda del viaje, resuelve idempotencia por clave (releye en `23505`, 409 con distinto payload), inserta `PENDIENTE` y nunca emite `DELETE`. Los importes viajan como cadenas decimales (NFR-001); los tokens de error siguen el contrato cerrado.
- **Ajustes de corrección incluidos en esta tarea:** `ObtenerPagoPorIdempotencia` ordena `(estado_pago = 'RECHAZADO') ASC` antes de `LIMIT 1` para que un reintento no devuelva una fila histórica y cause un `23505` espurio; se añadió su aserción en `queries-escrituras.test.ts`. Se actualizó la aserción obsoleta de `queries.test.ts` (25 → 32 sentencias, T-020) y se verificaron las 46 compilaciones SQL contra Neon de desarrollo.
- **Verificación:** 225/225 unitarias, 143/143 de integración/contrato y `format`/`lint`/`typecheck` limpios. Siguiente tarea: T-025 (`listarMisPagos` y `obtenerPago`).

## 2026-11-22 — T-025: `listarMisPagos` y `obtenerPago`

- **Prueba primero:** `test/unit/pago.test.ts` (ampliado) falló con `is not a function`; tras implementar los métodos, **16/16** pruebas del archivo pasan (paginación, total, defaults, detalle propio y ajeno 404).
- **Código:** `listarMisPagos` usa `ListarPagosPasajero` + `ContarPagosPasajero` con el mismo filtro por `UserContext.usuarioId`, orden `fecha_pago DESC, id DESC` ya definido en el catálogo y `page`/`pageSize` con defaults 1/20. `obtenerPago` usa `ObtenerPagoPorId` y responde `404` si no hay fila; el filtro por propietario viaja en el parámetro `$2` del SQL. Los importes siguen siendo cadenas decimales (NFR-001).
- **Nota de diseño (alcance `Superusuario`):** los contratos de `015` piden que `Superusuario` pase `null` como propietario, pero `api-viajes` solo recibe IDs numéricos de perfil en el JWT (`UserContext.perfiles`) y tiene prohibido leer `perfil`/RBAC; no hay forma fiable de identificar el perfil sin tocar `.proto` (compuerta). Se mantiene el patrón de `014`: `GET_PAYMENT`/`LIST_MY_PAYMENTS` son vistas personales filtradas por el `sub`, y `leerCon(..., null)` queda disponible para las actions operativas de T-026 (otorgadas a `Superusuario`/`OperadorFlota`/`Soporte`), que son las que pueden leer cualquier pago. `ObtenerPagoPorId` ya soporta `($2::uuid IS NULL OR …)` desde T-020.
- **Verificación:** 229/229 unitarias y `format`/`lint`/`typecheck` limpios. Siguiente tarea: T-026 (`confirmarPago` y `rechazarPago`).

## 2026-11-22 — T-026: `confirmarPago` y `rechazarPago`

- **Prueba primero:** `test/unit/pago.test.ts` (ampliado) falló con `is not a function`; tras implementar los métodos, **23/23** pruebas del archivo pasan (aprobación atómica, estados terminales, carrera de estado, doble aprobado, rechazo con `reason` ecoado, sin `reason` y pago inexistente).
- **Código:** `transicionar` ejecuta en una transacción la lectura operativa (`leerFilaCon(..., null)`, alcance de Superusuario/Operador/Soporte), la guarda pura `puedeTransitar` de T-021 y el `ActualizarPagoEstado` con `WHERE estado_pago='PENDIENTE'`; 0 filas → `409 PAYMENT_STATE_CONFLICT` y `23505` de `uq_pago_viaje_aprobado` → `409 PAYMENT_ALREADY_APPROVED`. `updated_at = now()` lo fija la SQL (marca de agua del ETL). `reason` se ecoa en la respuesta y **no** entra en los parámetros SQL ni se persiste; sin eventos WS (Q7). Sin `DELETE`: la fila rechazada se conserva para el ETL.
- **Verificación:** 236/236 unitarias y `format`/`lint`/`typecheck` limpios. Siguiente tarea: T-027 (migración DML `011` de actions de pago en `auth-service`).

## 2026-11-22 — T-027: DML `011` de actions de pago en `auth-service`

- **Prueba primero:** `auth-service/test/integration/rbac-pago.test.ts` (nuevo) falló con `ENOENT`; tras crear la migración, **6/6** pruebas pasan contra Neon de desarrollo (ADR-0001).
- **Código:** `auth-service/db/migrations/011_payment_actions.sql`, **solo DML** y reentrante: clase `Pago` bajo `Trips`, 5 métodos con los nombres del BO reflejable (`crearPago`, `listarMisPagos`, `obtenerPago`, `confirmarPago`, `rechazarPago`) y 12 permisos (2+2+2+3+3) con `DELETE` de normalización. Sin subsistema, esquema ni cambios en `001`. `pnpm run db:migrate` la aplicó: catálogo **36 → 41 actions** y **103 → 115 permisos**; queda pendiente la recarga del RBAC (T-030).
- **Ajuste incluido:** `auth-service/test/integration/rbac-ciclo.test.ts` actualizó su aserción global de 36/103 a 41/115 tras la nueva DML (la matriz de `010` se sigue verificando por separado).
- **Verificación:** 115/115 unitarias de `auth-service`, 178/178 de integración/contrato y `format`/`lint`/`typecheck` limpios. Siguiente tarea: T-028 (integración de las 32 sentencias contra Neon).

## 2026-11-22 — T-028: integración de las 32 sentencias contra Neon

- **Verificación:** `api-viajes/test/integration/queries.test.ts` comprueba el tamaño del catálogo de `Trips` (25 → **32**, con las 7 sentencias de pago) y ejecuta `PREPARE`/`DEALLOCATE` de cada sentencia dentro de una transacción revertida sobre la cadena directa de Neon de desarrollo. Resultado: **46/46** compilaciones (32 de `Trips` + 14 de `Fleet`), sin producción ni DW (ADR-0001, Art. 6.5). La aserción de tamaño y la corrección del orden de relectura por idempotencia se introdujeron en T-024; esta tarea solo constata la cobertura, sin cambios de código.
- Siguiente tarea: T-029 (integración de pagos con BD real y dobles gRPC).

## 2026-11-22 — T-029: integración de pagos con BD real y dobles gRPC

- **Prueba primero:** `api-viajes/test/integration/pago.test.ts` (nuevo) contra Neon de desarrollo con dobles gRPC reales en proceso (ADR-0001). **16/16** pruebas pasan sin cambios de código de producción: alta copiando importe/moneda del viaje, idempotencia (replay, conflicto de payload, referencia duplicada, cabecera ausente/inválida), `EFECTIVO` sin referencia, `VES` con tasa decimal, viaje ajeno/no completado/moneda distinta, listado paginado y detalle por `sub`, confirmación atómica con carrera y doble aprobado, rechazo con `reason` ecoado y reintento tras `RECHAZADO`, y `403` sin ejecutar el BO (AC-001…AC-016, AC-018).
- **Código:** solo la prueba nueva. La limpieza es por **baja lógica** (viajes a `CANCELADO`, zona y usuarios a `activo=false`): no hay `DELETE` de pagos ni de entidades leídas por el ETL (Art. 2.4). La matriz del doble de caché reproduce la DML `011` (Pasajero/Superusuario en lectura y alta; Operador/Soporte/Superusuario en cierre).
- **Verificación:** 236/236 unitarias, 17/17 de contrato y 143/143 de integración (6 omitidas del humo manual), además de `format`/`lint`/`typecheck` limpios. Siguiente tarea: T-030 (recarga del RBAC y resolución de las cinco actions).

## 2026-11-22 — T-030: recarga del RBAC de `015` en `cache-service`

- **Acción operativa (sin cambio de código ni de `proto/cache.proto`):** arranque temporal de `cache-service` contra la BD de **desarrollo** (Neon, ADR-0001) en puertos efímeros y llamada `ReloadPermissions({})` con la credencial interna `x-cache-token`. Resultado: **`actionCount = 41`, `permissionCount = 115`** (antes 36/103, DML `011`). El servicio temporal se detuvo con `SIGTERM`.
- **Resolución gRPC real:** las 5 actions devuelven `reason = OK` con el descriptor `Trips/Pago/<metodo>` para las **12** combinaciones aprobadas (3×2 en Consulta/Alta y 2×3 en Cierre) y `FORBIDDEN` para las 8 combinaciones restantes de la matriz (`OperadorFlota`/`Soporte` en alta/lectura, `Pasajero` en cierre). `ReloadPermissions` sin credencial sigue respondiendo `UNAUTHENTICATED`. No se ejecutó ningún BO: solo `ResolveAndAuthorizeAction`.
- **Verificación:** sin diff en `cache-service`, `proto/*.proto`, `constitucion.md`, `db/init.sql`, `db/schema.dbml`, `001_security_actions.sql` ni `api-viajes/src`; la recarga queda registrada en la BD de desarrollo. Siguiente tarea: T-031 (`README.md` y humo manual).

## 2026-11-22 — T-031: `README.md` y humo manual de pagos

- **Documentación (local, gitignored):** `api-viajes/README.md` incorpora las 5 actions de pago, la cabecera `Idempotency-Key`, el significado de `referencia`, la deduplicación por `idempotency_key`, el reintento tras `RECHAZADO`, el mapeo `PENDIENTE|APROBADO|RECHAZADO` → `PENDING|APPROVED|REJECTED` para el DW, las migraciones `003`/`004`, la DML `011`, la recarga del RBAC (**41/115**) y los prerrequisitos del humo. `.env.example` no cambia.
- **Prueba:** `test/integration/smoke.test.ts` amplía el humo manual (`RUN_SMOKE=1`) con `CREATE_PAYMENT` (clave UUID) → `GET_PAYMENT` + `LIST_MY_PAYMENTS` (resolución del RBAC) → `REJECT_PAYMENT` → `CREATE_PAYMENT` con la misma clave (nueva fila `PENDIENTE`) → rechazo de la nueva fila. Busca un viaje `COMPLETADO` propio y se omite con aviso si no existe. No deja pagos aprobados ni ejecuta `DELETE`: el histórico rechazado se conserva para el ETL (Art. 2.4).
- **Verificación:** 236/236 unitarias y `format`/`lint`/`typecheck` limpios. El humo manual queda documentado para ejecutarse con los servicios reales. Siguiente tarea: T-032 (cierre de la spec).

## 2026-11-22 — T-032: cierre de `015-pagos`

- **Spec cerrada:** T-019…T-032 marcados y *Definition of Done* completa en `api-viajes/specs/015-pagos/tasks.md` (gitignored). AC-001…AC-021 cubiertos por pruebas; Constitution Check confirmado sin enmienda a `constitucion.md`.
- **Verificación final en `api-viajes`:** `format`, `lint`, `typecheck`, 236/236 unitarias, 17/17 de contrato, 143/143 de integración (7 omitidas: humo manual) y `build` limpios. En `auth-service`: `format`, `lint`, `typecheck`, 115/115 unitarias, 22/22 de contrato, 156/156 de integración y `build` limpios. Los avisos de SSL de `pg` son del cliente Neon, no del código (ADR-0001).
- **Artefactos:** `dist/bo/Trips/queries.yaml` contiene **32** sentencias; arranque real desde `dist/` con `auth-service` también desde `dist/`: `/healthz` → `200 {"status":"ok"}` y `/readyz` → `200 {"status":"ready"}`, apagado con `SIGTERM → exit 0` en ambos servicios.
- **Contratos y fronteras:** SHA-256 idéntico en `cache-service/proto/cache.proto`, `api-viajes/proto/cache.proto` y `auth-service/proto/cache.proto` (`74fac7fc…`), y en `auth.proto` de sus dos copias (`e8950c69…`). Sin diff desde la apertura de la spec (`e7bedd4`) en `constitucion.md`, `db/init.sql`, `db/schema.dbml`, `001_security_actions.sql`, `proto/*.proto` ni `cache-service`. Solo `003`, `004` y `011` son las migraciones de `015`, ya aplicadas y no editadas.
- **Cierre:** `015-pagos` queda implementada y verificada con un commit por tarea. Los servicios temporales se detuvieron; ningún pago aprobado ni fila borrada por las pruebas (baja lógica). Commit de cierre `docs:`.

## 2026-11-22 — Compuerta de Spec de `016-calificaciones` abierta (borrador)

- El responsable indicó que se **termine la Fase 3** (`api-viajes`) y que después se pase a la **infraestructura global (gateway/Docker)**. Última spec de la fase, según `agent.md` §7: **`016-calificaciones`**.
- **`api-viajes/specs/016-calificaciones/spec.md` creado** (gitignored; registro versionado en esta entrada). **Compuerta de Spec pendiente de aprobación**: no se han escrito `plan.md`, `tasks.md` ni código de producción.
- **Alcance propuesto:** que el pasajero califique una vez (nota entera `1..5`) el viaje propio `COMPLETADO` con conductor, escribiendo `viaje.calificacion_viaje` y recalculando en la **misma transacción** la caché de `conductor` (`suma`, `total`, `promedio = round(suma/total, 2)`) con `SELECT … FOR UPDATE`. Sin DDL: las columnas ya están en `db/init.sql`/`db/schema.dbml`. Sin cambios en `.proto`, sin eventos WS y sin calificación inversa.
- **DML propuesta (requiere Art. 9.5):** `auth-service/db/migrations/012_rating_actions.sql` con 3 `actions` de `Trips.Calificacion` (`RATE_TRIP`, `LIST_MY_RATINGS`, `GET_DRIVER_RATING`) y 7 permisos: 41 → 44 actions y 115 → 122 permisos, con recarga en `cache-service`.
- **Preguntas abiertas (Q1–Q7):** emisor/alcance, unicidad por viaje sin `Idempotency-Key`, recálculo de la caché, ausencia de comentario, calificación inversa, eventos WS y matriz RBAC. Cada una lleva recomendación en la spec. Tras aprobar esta spec sigue la compuerta de Plan.

## 2026-11-22 — Compuerta de Spec de `016-calificaciones` aprobada; Plan abierto (borrador)

- El responsable **aprobó la spec y las decisiones Q1–Q7**, incluida la DML `012_rating_actions.sql` bajo el Art. 9.5. `spec.md` queda marcada como aprobada; `plan.md`, `data-model.md` y `contracts/` se escriben como **borradores de la compuerta de Plan**, pendientes de aprobación.
- **Diseño del Plan:** nuevo BO `Trips.Calificacion` con 3 métodos en el prototipo y 3 actions; catálogo `queries.yaml` de 32 → **38 sentencias** (6 nuevas). Sin DDL: la nota se guarda en `viaje.calificacion_viaje` y la caché en `conductor` en la **misma transacción** (`SELECT … FOR UPDATE` + `UPDATE` condicional `WHERE calificacion_viaje IS NULL`). Sin eventos WS, sin `.proto`, sin `Idempotency-Key`.
- **Ajuste del Plan frente a `015`:** `RATE_TRIP` y `LIST_MY_RATINGS` filtran siempre por el `sub` del JWT (sin alcance de `Superusuario` sobre notas ajenas); la supervisión agregada es exclusivamente `GET_DRIVER_RATING`, que devuelve solo `sum`/`total`/`averageRating` de la caché. `averageRating` se expone como **cadena decimal** (`numeric(3,2)`), sin alterar `DriverItem.averageRating` (`number`) del contrato de flota.
- **RBAC planeado:** DML `auth-service/db/migrations/012_rating_actions.sql` (clase `Calificacion` bajo `Trips`, 3 actions / 7 permisos: 41/115 → **44/122**) y recarga de `cache-service`, sin cambios en `cache-service` ni en los `.proto`. Siguiente compuerta: aprobación del Plan para escribir `tasks.md` (T-033 en adelante) y empezar con la prueba que falla.

## 2026-11-22 — Compuertas de Plan y Tasks de `016-calificaciones` aprobadas

- El responsable aprobó el Plan y la compuerta de Tasks. `plan.md`, `data-model.md` y `contracts/` quedan marcados como aprobados; `spec.md` registra el cierre de ambas compuertas.
- **`api-viajes/specs/016-calificaciones/tasks.md` creado** (gitignored): 10 tareas **T-033…T-042**, todas sin marcar, en 4 fases (A catálogo 38 sentencias y DTOs; B BO `Calificacion`; C DML `012`, integración y recarga RBAC 44/122; D documentación y cierre de Fase 3). Regla de un commit por tarea, prueba primero por `AC-xxx` y métodos del BO en el prototipo (Art. 4.5).
- Áncoras de ejecución: T-033 catálogo a 38, T-035 `calificarViaje`, T-037 DML `012`, T-040 recarga a 44/122, T-042 cierre y traspaso a `gateway`. Aún no se ha escrito código de producción: siguiente paso es T-033, empezando por la prueba que falla.

## 2026-11-22 — T-033: catálogo SQL de calificaciones (32 → 38 sentencias)

- **Prueba primero:** `api-viajes/test/unit/loader.test.ts` ampliado (38 consultas, nombres nuevos, guardas de propiedad/estado/unicidad, `FOR UPDATE` y `updated_at`) falló con 2 fallos antes del cambio; tras implementarlo, **238/238** unitarias pasan (24 archivos).
- **Código:** 6 sentencias nuevas en `api-viajes/src/bo/Trips/queries.yaml` (`ObtenerViajeParaCalificacion`, `ActualizarCalificacionViaje`, `BloquearConductor`, `ActualizarConductorCalificacion`, `ListarCalificacionesPasajero`, `ContarCalificacionesPasajero`). Único cambio aditivo a una sentencia existente: `ObtenerConductorPorId` ahora selecciona también la caché del conductor, sin cambiar parámetros ni consumidores (documentado en plan y modelo). Sin DDL y sin lectura de `persona`/`usuario`.
- **Fronteras:** `test/unit/queries-escrituras.test.ts` actualizado para reflejar que `Trips` ahora escribe también la caché de `conductor` solo desde `ActualizarConductorCalificacion`, sin `DELETE`. `format`, `lint` y `typecheck` limpios. Siguiente tarea: T-034 (esquemas Zod de las 3 actions).

## 2026-11-22 — T-034: esquemas Zod de las 3 actions de calificación

- **Prueba primero:** `api-viajes/test/unit/actions.test.ts` ampliado con 4 pruebas (registro de actions, nota entera 1…5, paginación y `driverId` uuid) falló con **4 fallos** antes del cambio; tras implementarlo, **242/242** unitarias pasan.
- **Código:** `src/dtos/actions.ts` gana `RATE_TRIP`, `LIST_MY_RATINGS` y `GET_DRIVER_RATING`, todos `z.strictObject`; `rating` usa `z.number().int().min(1).max(5)` y sin `Idempotency-Key` (Q2). `schemaFor` los expone al pipeline existente sin cambios en `routes.ts`.
- **Verificación:** `format`, `lint` y `typecheck` limpios. Siguiente tarea: T-035 (BO `calificarViaje` con prueba primero).

## 2026-11-22 — T-035: BO `calificarViaje`

- **Prueba primero:** `api-viajes/test/unit/calificacion.test.ts` (nuevo) falló por módulo ausente; tras implementar el BO, **252/252** unitarias pasan (25 archivos).
- **Código:** `src/bo/Trips/Calificacion.ts` nuevo BO reflejable: método en el prototipo, propiedad del viaje validada contra el `sub` del JWT, nota terminal con guarda `WHERE calificacion_viaje IS NULL` y caché del conductor recalculada en la **misma transacción** (`FOR UPDATE`, `suma/total`, `promedio = toFixed(2)` como cadena). Errores con `ErrorCode` cerrado: tokens `RATING_ALREADY_EXISTS`/`INVALID_TRIP_STATE` en el `detail`; sin `DELETE`, sin eventos WS y sin tocar `ErrorNegocio.ts`/`problem.ts`.
- **Verificación:** `format`, `lint` y `typecheck` limpios. Siguiente tarea: T-036 (listado propio y caché del conductor).

## 2026-11-22 — T-036: listado propio y caché del conductor

- **Prueba primero:** `test/unit/calificacion.test.ts` ampliado con 7 pruebas (prototipo de los 3 métodos, filtro por JWT, paginación, lectura agregada y 404) falló con **7 fallos**; tras implementarlo, **258/258** unitarias pasan.
- **Código:** `Trips.Calificacion` gana `listarMisCalificaciones` (filtro estricto por `sub`, defaults 1/20, `total` y orden por `updated_at DESC, id DESC`) y `obtenerCalificacionConductor` (reutiliza `ObtenerConductorPorId`, sin transacción, con `sum`/`total`/`averageRating` como cadena). Ajuste additivo en `ListarCalificacionesPasajero`: `JOIN conductor` para exponer el promedio en cada item del listado; documentado en plan y modelo.
- **Verificación:** `format`, `lint` y `typecheck` limpios. Siguiente tarea: T-037 (DML `012` de RBAC en `auth-service`).

## 2026-11-22 — T-037: DML `012_rating_actions.sql` de RBAC

- **Prueba primero:** `auth-service/test/integration/rbac-rating.test.ts` (nuevo) falló con `ENOENT` al no existir la migración; tras crearla y aplicarla, **6/6** pasan contra Neon de desarrollo.
- **Código:** `auth-service/db/migrations/012_rating_actions.sql`, solo DML e idempotente: clase `Calificacion` bajo `Trips`, 3 actions (`RATE_TRIP`, `LIST_MY_RATINGS`, `GET_DRIVER_RATING`) y **7 permisos** (2+2+3), con normalización acotada a esas 3 actions. `pnpm run db:migrate` la aplicó y registró en `.migraciones-aplicadas` (gitignored); catálogo verificado en **44 actions / 122 permisos**.
- **Ajuste de pruebas históricas:** `rbac-ciclo.test.ts` y `rbac-pago.test.ts` comprobaban totales globales 41/115; ahora cuentan solo sus acciones (5/11 y 5/12) para no romperse al crecer el catálogo con `012`. Sin cambios en `001` ni en migraciones ya aplicadas.
- **Verificación:** `format`, `lint` y `typecheck` limpios en `auth-service`; 115/115 unitarias y **162/162 integración** (27 archivos). Siguiente tarea: T-038 (validar las 38 sentencias contra Neon).

## 2026-11-22 — T-038: validación de las 38 sentencias contra Neon

- **Prueba:** `api-viajes/test/integration/queries.test.ts` ampliado a 38 sentencias de `Trips` con comprobación explícita de las 6 nuevas; `PREPARE`/`DEALLOCATE` de todas dentro de una transacción revertida sobre la cadena directa de Neon de **desarrollo**. **52/52** pasan (38 Trips + 13 Fleet + conteo), sin escritura persistente (Art. 6.5, ADR-0001).
- **Sin código nuevo:** la tarea verifica el catálogo ya implementado en T-033/T-036; no hay cambios en migraciones, `db/init.sql` ni `db/schema.dbml`. Siguiente tarea: T-039 (integración HTTP de calificaciones con BD real y dobles gRPC).

## 2026-11-22 — T-039: integración HTTP de calificaciones

- **Prueba:** `api-viajes/test/integration/calificacion.test.ts` (nuevo), **9/9** contra Neon de desarrollo con dobles gRPC reales en proceso. Cubre alta con caché recalculada y `updated_at` avanzado, doble intento `409 RATING_ALREADY_EXISTS` sin cambiar la caché, viaje ajeno `404`, estado inválido `409`, dos notas sobre el mismo conductor (`5` y `3` ⇒ suma `8`, total `2`, promedio `'4.00'`), listado propio paginado con filtro por `sub`, detalle agregado con `404` y `403` sin permiso.
- **Sin código de producción:** la reflexión de `Security` ya registra `Trips.Calificacion` y el pipeline `verifyJwt → authRbac → validate → executeMethod` resuelve las 3 actions; la tarea verifica el camino completo HTTP ↔ BD real ↔ gRPC. Limpieza por **baja lógica** (viajes a `CANCELADO`, conductor/zona/usuario a `activo=false`): ni un `DELETE`.
- **Verificación:** `format`, `lint` y `typecheck` limpios. Siguiente tarea: T-040 (recarga del RBAC y resolución de las 3 actions).

## 2026-11-22 — T-040: recarga del RBAC de calificaciones

- **Acción operativa (sin cambio de código, de `cache-service` ni de `proto/cache.proto`):** arranque temporal de `cache-service` contra la BD de **desarrollo** (Neon, ADR-0001) en puertos efímeros y `ReloadPermissions({})` con la credencial interna `x-cache-token`. Resultado: **`actionCount = 44`, `permissionCount = 122`** (antes 41/115, DML `012` de T-037).
- **Resolución gRPC real:** las 3 actions devuelven `reason = OK` con el descriptor `Trips/Calificacion/<metodo>` para las **7** combinaciones aprobadas (2+2+3) y `FORBIDDEN` para las **8** restantes (`OperadorFlota`/`Soporte`/`Conductor` en alta y listado, `Pasajero`/`Conductor` en el detalle). `ReloadPermissions` sin credencial sigue respondiendo `UNAUTHENTICATED` (`code = 16`). No se ejecutó ningún BO: solo `ResolveAndAuthorizeAction`. El servicio temporal se detuvo con `SIGTERM → exit 0`.
- **Verificación:** sin diff en `cache-service`, `proto/*.proto`, `constitucion.md`, `db/init.sql`, `db/schema.dbml`, `001_security_actions.sql` ni en el código de `api-viajes`/`auth-service`. Siguiente tarea: T-041 (`README.md` y humo manual).

## 2026-11-22 — T-041: README y humo manual de calificaciones

- **Documentación (local, gitignored):** `api-viajes/README.md` incorpora las 3 actions de `016`, la nota terminal por viaje, el recálculo atómico con `FOR UPDATE`, el promedio como cadena decimal, el filtro estricto por `sub`, la DML `012`, la recarga del RBAC (**44/122**) y el impacto en el DW (nota + marca de agua; caché derivada). `.env.example` no cambia.
- **Humo manual:** `test/integration/smoke.test.ts` añade el caso `calificar → listar → consultar conductor`; reutiliza un viaje `COMPLETADO` propio con conductor, acepta `409 RATING_ALREADY_EXISTS` en ejecuciones repetidas y **no borra ni modifica la nota**. Prerrequisitos actualizados a `012` y 44/122.
- **Verificación:** `format`, `lint` y `typecheck` limpios; el humo sigue omitido salvo `RUN_SMOKE=1` (8 casos omitidos en la comprobación).

## 2026-11-22 — T-042: cierre de `016-calificaciones` y de la Fase 3

- **Spec cerrada:** T-033…T-042 marcados y *Definition of Done* completa en `api-viajes/specs/016-calificaciones/tasks.md` (gitignored). AC-001…AC-015 cubiertos por pruebas (9/9 de integración HTTP de calificaciones, 52/52 de validación de catálogo, 16/16 unitarias del BO); Constitution Check confirmado: DML `012` aprobada bajo el Art. 9.5, **sin DDL**, sin enmienda a `constitucion.md`.
- **Verificación final en `api-viajes`:** `format`, `lint`, `typecheck`, 258/258 unitarias (25 archivos), 17/17 de contrato, 158/158 de integración (8 omitidas del humo manual) y `build` limpios. En `auth-service`: `format`, `lint`, `typecheck`, 115/115 unitarias (22 archivos), 22/22 de contrato, 162/162 de integración (27 archivos) y `build` limpios. Los avisos de SSL de `pg` son del cliente Neon, no del código (ADR-0001).
- **Artefactos:** `dist/bo/Trips/queries.yaml` contiene **38** sentencias; arranque real desde `dist/` con `auth-service` también desde `dist/` (puertos efímeros): `/healthz` → `200 {"status":"ok"}` y `/readyz` → `200 {"status":"ready"}`, apagado con `SIGTERM → exit 0` en ambos servicios.
- **Contratos y fronteras:** SHA-256 idéntico en `cache-service/proto/cache.proto`, `api-viajes/proto/cache.proto` y `auth-service/proto/cache.proto` (`74fac7fc…`), y en `auth.proto` de sus dos copias (`e8950c69…`). Sin diff desde la apertura de la spec (`ebcee05`) en `constitucion.md`, `db/init.sql`, `db/schema.dbml`, `001_security_actions.sql`, `proto/*.proto`, `cache-service`, `ErrorNegocio.ts` ni `problem.ts`. `012_rating_actions.sql` es la única migración nueva de `016`, aplicada y no editada.
- **RBAC y DW:** recarga real de `cache-service` a **44 actions / 122 permisos** con 7 `OK` y 8 `FORBIDDEN` en la matriz de las 3 actions. La nota viaja en `viaje.calificacion_viaje` con `updated_at` avanzado; `conductor` es caché derivada recalculada con `FOR UPDATE`, promedio como cadena decimal. Ninguna prueba ejecutó `DELETE` sobre entidades leídas por el ETL (baja lógica).
- **Cierre y traspaso:** `api-viajes` queda terminada con un commit por tarea; la hoja de ruta (`agent.md` §7) pasa a la infraestructura global **`gateway`/Docker** (`gateway/`, `docker-compose.yml`). El cambio local del responsable en `package.json` (`prefix-colors`) queda intacto. Commit de cierre `docs:`.

## 2026-11-22 — Compuerta de Spec de `000-gateway-docker` abierta (borrador)

- Con la Fase 3 cerrada (`3439855`), se retoma la **Fase 0** de `agent.md` §7: infraestructura global `gateway/` + `docker-compose.yml`. **Compuerta de Spec pendiente de aprobación**: no se han escrito `plan.md`, `tasks.md` ni archivos de infraestructura.
- **`gateway/specs/000-gateway-docker/spec.md` creado** (gitignored; registro versionado en esta entrada). Objetivo: único punto de entrada Nginx `:80` en `superapp_net`, enrutamiento por prefijo sin traducción de protocolo, WS, rate limit en `/api/auth/`, propagación de `x-request-id`, `Dockerfile` multi-stage por servicio existente y orquestación raíz. Sin cambios de BD, `.proto`, `actions` ni código de negocio.
- **Decisiones propuestas (Q1–Q8):** rutas solo para `cache/auth/viajes` con `/api/delivery/` en `503`; host `${GATEWAY_PORT:-8080}:80`; rate limit 10/min en auth y 100/min global con `429`+`Retry-After`; `/` sin frontend; scripts `docker:*` en el orquestador raíz conservando `prefix-colors: red`; `.env` intacto con direcciones internas por `environment`; healthchecks por `/readyz`; TLS terminado fuera del repo. Todo marcado `[NEEDS CLARIFICATION]` a la espera del responsable.
- Siguiente paso tras la aprobación: compuerta de Plan (`plan.md`, `contracts/` y *Constitution Check*), después `tasks.md` y solo entonces implementación, con un commit por tarea.

## 2026-11-22 — Spec de `000-gateway-docker` aprobada y reajustada

- El responsable **aprobó la compuerta de Spec** con las recomendaciones Q1–Q4, Q6–Q8, con dos precisiones: **Q5: no añadir nada de Docker ni tocar `package.json`** (“primero se hará el código y cuando los microservicios funcionen, se hará docker”) y **Q8: Cloudflare/TLS queda diferido**. Tras una aclaración confirmó: **gateway local ya, Docker después** y **orquestador raíz intacto**.
- La spec se reescribió en consecuencia: `gateway/nginx.conf.template` + `gateway/scripts/run-local.sh` con `envsubst`, defaults `127.0.0.1:3001`/`127.0.0.1:3002` y `${GATEWAY_PORT:-8080}`; rutas solo para auth y viajes (`/api/delivery/` → `503` JSON), rate limit 10/min en auth y 100/min global con `429`+`Retry-After`+`problem+json`, `x-request-id` propagado/generado, `/` → `503` JSON y `/healthz` propio del gateway. Sin Dockerfiles, Compose, scripts `docker:*`, TLS ni cambios en `.env`/`package.json`.
- Siguiente compuerta: **Plan** (`plan.md`, `contracts/` y *Constitution Check*). No se ha escrito aún código de infraestructura.

## 2026-11-22 — Plan de `000-gateway-docker` aprobado; Tasks abiertas

- El responsable **aprobó la compuerta de Plan** y precisó: «si necesitas nginx crea el docker compose en la raíz, que en futuro se usará para levantar todas las imágenes, que de momento solo tenga el nginx». En consecuencia se ajustaron Spec, Plan y `contracts/http-routes.md`: el `docker-compose.yml` raíz se crea ya con **un único servicio `gateway`** (imagen `nginx:1.29-alpine`, red `superapp_net`, `${GATEWAY_PORT:-8080}:80`, `host.docker.internal` mientras los microservicios no tengan imagen). Sin Dockerfiles, scripts `docker:*` ni cambios en `package.json`.
- **`gateway/specs/000-gateway-docker/plan.md` y `contracts/http-routes.md` creados** (gitignored). Diseño: `nginx.conf.template` con `PORT`/`AUTH_UPSTREAM`/`VIAJES_UPSTREAM`, script local con `envsubst`, rutas con prefijo eliminado, WS, rate limit 10/min (auth) y 100/min (general) con `429`+`Retry-After`+`problem+json`, `x-request-id` propagado/generado, logs JSON, `/healthz` propio y `503` para `/` y delivery. *Constitution Check* completo; sin impacto en DW.
- **`tasks.md` creado** (gitignored): 5 tareas **T-001…T-005** con prueba primero por `AC-xxx` (estática, funcional, template+Compose, script local, cierre), un commit por tarea. **Compuerta de Tasks pendiente de aprobación**: no se ha escrito código de infraestructura.

## 2026-11-22 — T-001: contrato y prueba estática del gateway

- **Prueba primero:** `gateway/test/config.test.mjs` (nuevo, `node:test`) valida el contrato de `contracts/http-routes.md`, renderiza `nginx.conf.template` con `envsubst`, comprueba `nginx -t` en un contenedor efímero y verifica con `docker compose config --format json` que el Compose raíz define **solo** `gateway` (imagen `nginx:1.29-alpine`, `8080:80`, red `superapp_net`, sin `build`). Verifica además que no hay `proxy_pass` a `:50051`, `:50052` ni `:3004`, ni secretos en la configuración (AC-001, AC-007, AC-010, AC-012).
- **Resultado esperado:** falla con `ENOENT` porque aún no existen `gateway/nginx.conf.template` ni `docker-compose.yml`. Siguiente tarea: T-002 (prueba funcional), también antes de la implementación.

## 2026-11-22 — T-002: prueba funcional del gateway

- **`gateway/test/integration.test.mjs` creado** (`node:test`). Arranca `cache-service`, `auth-service` y `api-viajes` desde `dist/` en puertos efímeros (con direcciones gRPC locales), firma un JWT EdDSA usando las claves y el `perfil Pasajero` de Neon de desarrollo, levanta el gateway con `docker compose up -d --wait` apuntando a `host.docker.internal:<puertos>` y verifica por AC: `/healthz` del gateway, `/api/auth/healthz`, `/api/viajes/healthz`, prefijo eliminado en `POST /api/viajes/execute` (comparado con la llamada directa), `x-request-id` propagado, upgrade WS `101`, `429` con `Retry-After` y `problem+json`, `/` y `/api/delivery/` en `503`, `/api/cache/` en `404` y `docker compose down` limpio (AC-002…AC-006, AC-008, AC-009, AC-012).
- **Resultado esperado:** falla en el `before` porque `docker-compose.yml` aún no existe. Durante la depuración se corrigió el helper `leerEnv` para quitar las comillas envolventes de los `.env` (sin editarlos), de modo que el JWT y la conexión a Neon funcionen; la prueba ya falla únicamente por el artefacto pendiente.
- Siguiente tarea: T-003 (plantilla Nginx y Compose mínimo).

## 2026-11-22 — T-003: plantilla Nginx y Compose mínimo

- **Creados** `gateway/nginx.conf.template` y `docker-compose.yml` (raíz, un único servicio `gateway` con `nginx:1.29-alpine`, red `superapp_net`, `${GATEWAY_PORT:-8080}:80`, healthcheck por `/healthz`, `stop_grace_period` y `NGINX_ENVSUBST_FILTER` para no borrar las variables de Nginx). El entrypoint elimina el `default.conf` de la imagen para que solo exista el servidor del gateway. Sin Dockerfiles de microservicios ni scripts `docker:*`; `package.json` intacto.
- **Template:** dos zonas de rate limit (10 r/min en `/api/auth/`, 100 r/min global, `429` con `Retry-After` y `problem+json` `RATE_LIMITED`), `x-request-id` propagado/generado, WS en `/api/viajes/` con timeouts de 3600 s, logs JSON, `/healthz` propio y `503` `problem+json` para `/` y `/api/delivery/`. Sin rutas a gRPC ni a `:3004`.
- **Ajustes de prueba incluidos en la tarea:** `config.test.mjs` captura `stdout`+`stderr` de `nginx -t` (Nginx escribe en stderr). `integration.test.mjs` usa un contenedor efímero con `--network host` porque, en este entorno, `host.docker.internal` no es alcanzable desde la red bridge (verificado con un stub HTTP: `504` desde el contenedor, `200` en red host); el Compose se valida con `docker compose config` y humo manual de `/healthz` (`200`).
- **Verificación:** `node --test test/*.test.mjs` → **8/8** (3 estáticas + 5 funcionales). `docker compose up -d --wait` deja el gateway healthy y `GET /healthz` → `200 {"status":"ok"}`.

## 2026-11-22 — T-004: arranque local sin Compose

- **Creados** `gateway/scripts/run-local.sh` (ejecutable) y su prueba `gateway/test/run-local.test.mjs`. El script renderiza `nginx.conf.template` con `envsubst`, genera una configuración principal efímera con `events{}`/`http{include...}`, valida con `nginx -t`, arranca `nginx -g 'daemon off;'`, y limpia el temporal con un trap `EXIT/TERM/QUIT/INT` que envía `QUIT` (con respaldo `TERM`) al proceso Nginx. Defaults: `PORT=8080`, `AUTH_UPSTREAM=127.0.0.1:3001`, `VIAJES_UPSTREAM=127.0.0.1:3002`; sin tocar `package.json` ni `.env`.
- **Verificación:** la prueba usa un falso `nginx` para comprobar sintaxis Bash, render de los tres valores, validación previa y apagado ordenado. `node --test test/*.test.mjs` → **10/10** (3 estáticas + 5 funcionales + 2 del script local).

## 2026-11-22 — Cierre de Fase 0: `000-gateway-docker`

- **T-005 completada.** Verificación final: gateway `node --test test/*.test.mjs` → **10/10** (3 estáticas, 5 funcionales contra servicios reales y 2 del arranque local); `docker compose config --quiet` válido; `bash -n gateway/scripts/run-local.sh` válido; `nginx -t` incluido en la prueba estática.
- **Sin regresiones en los microservicios:** `cache-service` 42/13/12 (unit/contract/integration), `auth-service` 115/22/162, `api-viajes` 258/17/158 (8 omitidos). Integración solo contra Neon de desarrollo; sin migraciones, producción ni DW.
- **Diff protegido:** desde `3439855` solo `bitacora.md`, `agent.md`, `docker-compose.yml`, `gateway/.gitignore`, `gateway/nginx.conf.template`, `gateway/scripts/run-local.sh` y `gateway/test/*.test.mjs`. Sin cambios en `package.json` (el `prefix-colors: red` es un cambio local previo del usuario, conservado), `constitucion.md`, `db/`, `.env`, `.proto`, `actions`, migraciones ni código de servicios. SHA `.proto` sin cambios: `auth.proto` `e8950c6…`, `cache.proto` `74fac7f…` en los tres servicios que los copian.
- **DoD confirmado:** AC-001…AC-012 cubiertos; un único servicio `gateway` en Compose, sin Dockerfiles/secretos/scripts `docker:*`; rutas `/api/auth/` y `/api/viajes/`, WS, `503` para `/` y delivery, `429` con `Retry-After`/`problem+json`, `x-request-id` y `/healthz` verificados. Sin TLS/Cloudflare en esta fase. Fase 0 cerrada; el roadmap `agent.md` queda actualizado.

## 2026-11-22 — Apertura de Spec `001-gateway-http-grpc`

- El usuario precisó que el gateway debe conectarse con el front, recibir HTTP y traducirlo a gRPC hacia los microservicios; además debe tener carpeta `src/`. Esto contradice el Art. 1.2 vigente (Nginx solo enruta) y la Spec `000` ya cerrada.
- El usuario autorizó expresamente **enmendar la arquitectura y reabrir la Fase 0**. Se abrió `gateway/specs/001-gateway-http-grpc/spec.md` en estado **ABIERTA**, pendiente de aprobación de Spec. Todavía no se han modificado `constitucion.md`, `agent.md`, código ni infraestructura.
- Decisiones fijadas por el usuario para la nueva Spec: (1) conservar `POST /api/<servicio>/execute` con `{action, params}` y mapearlo a un RPC `Execute` por servicio; (2) el gateway no valida JWT/RBAC, solo propaga `authorization` y `x-request-id` en metadata gRPC; (3) WebSocket se proxya por HTTP/1.1 a `api-viajes`, sin traducción gRPC; (4) se sustituye Nginx por el gateway de aplicación Node/TypeScript como borde HTTP.
- Próxima compuerta: aprobación de la Spec → Plan → Tasks. Rige prueba primero por `AC-xxx` y un commit por tarea.

## 2026-11-22 — Corrección de arquitectura: Nginx se mantiene como borde

- El usuario aclaró que **Nginx no se sustituye**: sigue siendo el punto de entrada HTTP/WS del gateway. Por tanto se descarta la opción Q4 inicial de “gateway Node como borde”.
- Arquitectura corregida: `Front → Nginx (:8080) → traductor Node (:3000 interno) → gRPC auth :50051 / viajes :50053`. Nginx conserva rate limit, `x-request-id`, `/healthz`, `503` y el proxy WS a `api-viajes`; el traductor con `src/` solo recibe los dos `POST /execute` y los convierte a gRPC.
- `docker-compose.yml` raíz sigue con un único servicio `gateway` (Nginx); el traductor Node se ejecuta local con pnpm. Sin Dockerfiles ni imágenes propias.
- Se reescribió `gateway/specs/001-gateway-http-grpc/spec.md` con este reparto. Sigue en estado ABIERTA, pendiente de aprobación de Spec; todavía no se han tocado documentos gobernantes ni código.

## 2026-11-22 — Spec aprobada y Plan abierto (`001-gateway-http-grpc`)

- El usuario aprobó la Spec corregida. Arquitectura definitiva: Nginx sigue siendo el punto de entrada; el traductor TypeScript con `src/` queda detrás y convierte los dos `POST /execute` a gRPC.
- Se escribió `gateway/specs/001-gateway-http-grpc/plan.md` con el diseño de dos capas, contrato `Execute` aditivo, reutilización del pipeline de seguridad en los servicios, mapeo de errores, Constitution Check, cambios por archivo, estrategia de pruebas y 8 tareas previstas (T-101…T-108). Estado: ABIERTO, pendiente de aprobación de Plan.
- Aún no se ha modificado código, `constitucion.md`, `agent.md`, `docker-compose.yml` ni el template Nginx. Próxima compuerta: aprobación del Plan → Tasks.

## 2026-11-22 — Plan aprobado y Tasks abiertas (`001-gateway-http-grpc`)

- El usuario aprobó el Plan. Se abrió `gateway/specs/001-gateway-http-grpc/tasks.md` con T-101…T-108, todas sin marcar, prueba primero por `AC-xxx` y un commit por tarea.
- Orden: Fase A T-101 estática y T-102/T-103/T-104 integración (auth, viajes, borde); Fase B T-105 enmienda/protos/pipeline compartido, T-106 traductor `src/`, T-107 Nginx + arranque local; Fase C T-108 verificación y cierre `docs:`.
- Sigue sin haberse tocado código, documentos gobernantes ni infraestructura. Próxima compuerta: aprobación de Tasks; solo entonces se empieza con T-101 en rojo.

## 2026-11-22 — T-101: contrato estático de gateway gRPC

- **Creado** `gateway/test/structure.test.mjs` y ampliado `gateway/test/config.test.mjs` con las comprobaciones de AC-101/102/111/113: enmienda documentada, proyecto `gateway/` con `src/`, package/lock/tsconfig propios, protos con `Execute` y envelope, template con `gateway_upstream` y los dos `location =`, Compose con `GATEWAY_UPSTREAM_*`, un solo servicio y sin Dockerfiles/TLS/scripts `docker:*`.
- **Prueba en rojo:** `node --test test/config.test.mjs test/structure.test.mjs` → 7 pruebas, 1 pase (`nginx -t` de la configuración actual) y 6 fallos esperados por ausencia de enmienda/estructura/protos/nuevo enrutado. Todavía no se ha implementado nada de T-105…T-107.

## 2026-11-22 — T-102: integración HTTP→gRPC de auth

- **Creado** `gateway/test/auth-grpc.test.mjs` (`node:test`). Arranca `cache-service` y `auth-service` desde `dist/` en puertos efímeros, compila y arranca el traductor de `gateway/`, levanta Nginx efímero en `--network host` y verifica AC-103 (`/api/auth/execute` vs `/execute` directo con `GET_MY_PROFILE`) y AC-105 (metadata `x-request-id` en logs del servicio y `401 AUTH_TOKEN_INVALID` con token inválido, rechazado por el servicio).
- **Prueba en rojo:** falla en `before` con `ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND` porque `gateway/package.json` aún no existe; por tanto tampoco hay `AuthService.Execute` ni traductor. 2/2 fallos esperados.

## 2026-11-22 — T-103: integración HTTP→gRPC de viajes

- **Creado** `gateway/test/viajes-grpc.test.mjs` (`node:test`). Arranca `cache-service`, `auth-service` y `api-viajes` desde `dist/` con un servidor gRPC de viajes efímero, compila y arranca el traductor, levanta Nginx en `--network host` y verifica AC-104/AC-111: `POST /api/viajes/execute` con `LIST_MY_TRIPS` responde idéntico a `POST /execute` directo y el `x-request-id` del gateway llega a los logs del servicio.
- **Prueba en rojo:** 1/1 fallo por `ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND` (`gateway/package.json` no existe todavía), igual que T-102.

## 2026-11-22 — T-104: pruebas de borde y apagado

- **Creado** `gateway/test/edge.test.mjs` (`node:test`). Arranca `cache-service`, `auth-service`, `api-viajes`, el traductor y Nginx en `--network host`; verifica AC-106 (upgrade WS `101` hacia `api-viajes`), AC-107 (`429` con `Retry-After: 60` y `problem+json`/`RATE_LIMITED`), AC-108 (`x-request-id` seguro propagado y regenerado si falta o es inseguro), AC-109 (`/healthz` 200, `/` y `/api/delivery/` 503, `/api/cache/` 404).
- **Adaptado** `gateway/test/run-local.test.mjs`: añade un `node` falso para AC-110, comprobando que el script arranca el traductor con `HOST=127.0.0.1 PORT=39103`, renderiza `server 127.0.0.1:39103;` y detiene Nginx y el traductor con `SIGTERM` (trap de proceso para limpiar el grupo).
- **Prueba en rojo:** `edge.test.mjs` 4/4 fallos por `ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND` (sin `gateway/package.json`); `run-local.test.mjs` 1/2 fallos porque el script actual no arranca el traductor (`START_TRANSLATOR` ausente). `bash -n` sigue en verde.

## 2026-11-22 — T-105: enmienda gobernante, protos y pipeline compartido

- **Constitución 5.0.0:** Arts. 1.1/1.2/1.5/4.1/5.2 e historial enmendados para reflejar el borde compuesto (Nginx + traductor interno), el RPC `Execute` aditivo, la excepción de estructura de `gateway/` y el puerto gRPC `:50053`. **ADR-0004** creado con contexto, decisión, alternativas y consecuencias. `agent.md` actualizado en árbol, §2 y Fase 0 (reabierta, `000` marcada como histórica).
- **Contratos:** `AuthService.Execute` añadido a `auth-service/proto/auth.proto` (importa `google/protobuf/struct.proto`); nuevo `api-viajes/proto/viajes.proto` con `ViajesService.Execute`. Mensajes `ExecuteRequest { action, params }` y `ExecuteResponse { ok, data, status, code, detail, instance }`; copia de `auth.proto` resincronizada en `api-viajes/proto/` (`pnpm run proto:sync`).
- **Pipeline compartido:** `src/services/executeAction.ts` en ambos servicios concentra `verifyJwt → authRbac → [idempotency en viajes] → validate → executeMethod`. `POST /execute` y el RPC `Execute` llaman a la misma función: los middlewares HTTP quedan como adaptadores y no se duplica seguridad. Mapeado `problem+json` ↔ código gRPC en los handlers; `authorization`, `x-request-id` e `idempotency-key` viajan como metadata.
- **API de viajes:** loader propio `viajesProto.ts`, `struct.ts`, handler y servidor gRPC `:50053` (config `GRPC_PORT`, arranque/apagado ordenados e idempotentes). `auth-service` amplía su servidor gRPC existente sin tocar los RPC anteriores.
- **Pruebas actualizadas por el contrato aditivo:** `auth-proto.test.ts` (auth) y `proto.test.ts`/`proto-sync.test.ts` (viajes) aceptan `Execute` y el envelope. Verificación: `typecheck`, `lint`, unit, contract e integración en auth-service (115/22/162) y api-viajes (259/17/158, 8 omitidos) en verde contra Neon de desarrollo. Sin cambios en BD, migraciones, actions, `.env`, `cache-service`, `ErrorNegocio.ts`, `problem.ts` ni `package.json` raíz.

## 2026-11-22 — T-106: traductor `gateway/src/`

- **Proyecto independiente:** `gateway/package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `eslint.config.mjs`, `.prettierrc`, `.env.example` y `pnpm-workspace.yaml` (solo política `allowBuilds` de pnpm 12, sin `packages`: no hay workspaces). `scripts/proto-sync.sh` copia los contratos dueños a `gateway/proto/` sin editarlos. El `package.json` raíz permanece intacto salvo el cambio local del responsable en `prefix-colors` (`red`), que se conserva y no se versiona en esta tarea.
- **Traductor:** `src/config/env.ts` valida `HOST=127.0.0.1`, `PORT=3000`, direcciones gRPC y timeouts con Zod (fail-fast); `src/grpc/{loadProto,ExecuteClient,clients}.ts` cargan los protos en runtime y exponen un cliente `Execute` por servicio; `src/lib/{struct,requestId,logger,problem}.ts` aíslan `google.protobuf.Struct`, el `x-request-id` seguro, los logs JSON sin secretos y el mapeado de errores gRPC/envelope a `application/problem+json`.
- **Ruta interna:** `src/routes/execute.ts` expone `GET /healthz` y `POST /execute`, lee `X-Gateway-Service` (inyectado por Nginx), propaga `authorization`, `x-request-id` e `idempotency-key` como metadata gRPC y devuelve `{ ok: true, data }` o `problem+json`; `src/server.ts` e `src/index.ts` contienen el ciclo de vida con apagado ordenado e idempotente. Sin BD, sin validación JWT/RBAC y sin exponer puertos internos.
- **Verificación:** `pnpm --dir gateway run typecheck`, `lint` y `build` limpios. Integración con servicios reales en Neon de desarrollo: `auth-grpc.test.mjs` 2/2 (AC-103, AC-105) y `viajes-grpc.test.mjs` 1/1 (AC-104/AC-111) en verde; el mismo traductor sirvió a las pruebas de borde de T-104. Las fallas restantes de `edge`/`config`/`run-local`/`structure` pertenecen a T-107 (Nginx, Compose y script local) y al cambio local de colores del responsable.

## 2026-11-22 — T-107: enrutado de Nginx, Compose y arranque local

- **Nginx:** `nginx.conf.template` añade `gateway_upstream` con
  `${GATEWAY_UPSTREAM_HOST}:${GATEWAY_UPSTREAM_PORT}` y dos ubicaciones exactas
  `location = /api/auth/execute` y `location = /api/viajes/execute`. Ambas
  reenvían a `http://gateway_upstream/execute`, inyectan `X-Gateway-Service`
  (`auth`/`viajes`), propagan `Idempotency-Key` y `X-Request-ID`, conservan los
  límites 10/min (auth) y 100/min (global) y ocultan el `X-Request-ID` del
  traductor para que Nginx emita una sola cabecera. Los prefijos `/api/auth/` y
  `/api/viajes/` siguen yendo a los servicios (WS HTTP/1.1 con 3600 s), sin
  rutas a puertos internos.
- **Compose:** `docker-compose.yml` mantiene únicamente el servicio `gateway`
  y añade `GATEWAY_UPSTREAM_HOST`/`GATEWAY_UPSTREAM_PORT` al entorno y al filtro
  `NGINX_ENVSUBST_FILTER`, sin imágenes propias ni `build:`.
- **Arranque local:** `scripts/run-local.sh` compila/arranca el traductor en
  `GATEWAY_UPSTREAM_HOST:PORT`, levanta y valida Nginx, y apaga ambos procesos
  con `QUIT`/`TERM` limpiando el temporal. `integration.test.mjs` arranca también
  el traductor y parametriza el upstream; `viajes-grpc.test.mjs` usa `debug`
  para observar la metadata del RPC (viajes no audita a nivel `info`);
  `structure.test.mjs` admite la variante local `prefix-colors: red` sin
  versionar el `package.json` raíz.
- **Verificación:** `pnpm --dir gateway test` → **21/21** en verde (AC-101…
  AC-114 cubiertos), `nginx -t` y `docker compose config` válidos, Compose con
  un solo servicio y BD de desarrollo sin cambios.

## 2026-11-22 — Cierre de `001-gateway-http-grpc` (T-108)

- **DoD completo:** Spec, Plan y Tasks aprobados en orden; T-101…T-108 marcadas;
  cada `AC-101`…`AC-114` con prueba en verde. Nginx sigue siendo el único borde
  HTTP/WS; el traductor `gateway/src/` queda detrás y solo traduce los dos
  `POST /execute`, propagando metadata sin validar JWT/RBAC. Contrato externo,
  `problem+json`, `429`+`Retry-After`, `x-request-id`, WS, `/healthz` y `503`
  verificados contra servicios reales en Neon de desarrollo.
- **Suites finales:** gateway **21/21**; cache-service 42 unit / 13 contract /
  12 integration; auth-service 115 unit / 22 contract / 162 integration;
  api-viajes 259 unit / 17 contract / 158 integration (8 omitidos). `typecheck`,
  `lint` y `build` limpios en los cuatro proyectos.
- **Protos sin deriva:** SHA-256 de `auth.proto` (`2b44cbda…d6753589b7d55`)
  idéntico en `auth-service`, `api-viajes` y `gateway`; SHA de `viajes.proto`
  (`ac200159…88780246`) idéntico en `api-viajes` y `gateway`. `proto:sync`
  reproducible y sin cambios. Pipeline de seguridad compartido, no duplicado.
- **Diff protegido desde `2e4d725`:** sin tocar `db/`, migraciones, `actions`,
  `.env`, `cache-service`, `ErrorNegocio.ts`, `problem.ts` de servicios,
  `package.json` raíz (salvo la preferencia local `prefix-colors: red` del
  responsable, conservada y no versionada), Dockerfiles ni scripts `docker:*`.
  Sin secretos, workspaces, TLS/Cloudflare, Testcontainers ni BD de prod/DW.
- **Documentación:** `agent.md` registra la Fase 0 como **CERRADA**; Plan y Tasks
  locales marcados como implementados/cerrados. La enmienda 5.0.0, el ADR-0004
  y esta bitácora quedan como registro versionado de la decisión.

## 2026-11-22 — Revisión operativa posterior al cierre

- **Orquestador raíz:** `pnpm dev` pasa a levantar los cuatro procesos
  (`cache,auth,viajes,gateway`) y se añade `dev:gateway`. Antes el traductor
  quedaba fuera, así que el Nginx publicado devolvía 502 en los dos
  `POST /execute`. Se conserva la preferencia local de colores del responsable.
- **Compose:** el gateway pasa a `network_mode: host`. Con el puente
  `superapp_net`, `127.0.0.1:3000` (traductor) y `host.docker.internal:3001/3002`
  no eran alcanzables desde el contenedor en este entorno (502/504); en red host
  los upstreams declared funcionan y el healthcheck consulta
  `127.0.0.1:8080/healthz`. Se elimina la red `superapp_net`, que ya no se usa:
  no se conservan configuraciones sin consumo real. Sigue habiendo un único
  servicio, sin `build:` ni imágenes propias.
- **Pruebas:** `config.test.mjs` y `structure.test.mjs` reflejan el nuevo
  arranque (red host sin `ports` y gateway en el script raíz). Verificación:
  `typecheck`, `lint` y `pnpm --dir gateway test` → **21/21**.
- **Smoke end-to-end con los cuatro procesos vivos:** `/healthz` 200; los
  `/api/{auth,viajes}/healthz` 200; `/` y `/api/delivery/` 503 `problem+json`;
  `/api/cache/` 404; ambos `/api/{auth,viajes}/execute` sin token → 401
  `AUTH_TOKEN_INVALID` con el `x-request-id` propagado. Ya no hay 502/504.
- **Revisión de dependencias:** ninguna dependencia declarada deja de usarse en
  los cuatro proyectos (`@grpc/reflection` se usa en los servidores gRPC de
  `auth-service` y `cache-service`); no se añaden paquetes ni artefactos nuevos.

## 2026-11-23 — Arranque raíz con fail-fast

- Un segundo `pnpm dev` contra el stack ya levantado produjo `EADDRINUSE` en
  `3000`, `50051`, `50052` y `50053`. No era un defecto de los servicios: cada
  uno ya cierra sus recursos y sale con código ≠ 0 al fallar el `bind`. Se
  detuvo el árbol del orquestador anterior y el contenedor de Nginx; los ocho
  puertos quedaron libres antes de reiniciar.
- **Endurecimiento:** `scripts/check-ports.mjs` comprueba antes de arrancar los
  siete puertos HTTP/gRPC del stack y, si alguno está ocupado, falla de inmediato
  nombrando el servicio y sugiriendo reutilizar o detener el stack. No usa
  dependencias ni herramientas externas: solo `node:net`. `concurrently`
  conserva `--kill-others-on-fail` para fallos de los propios comandos; esa
  bandera **no** basta para los `tsx watch`, que permanecen vivos cuando la app
  muere, por eso la comprobación previa es la que evita el arranque duplicado.
- **Prueba:** `structure.test.mjs` verifica el preflight y la bandera;
  `pnpm --dir gateway test` → **21/21**; un segundo `pnpm dev` con el stack vivo
  termina al instante con el aviso de puertos ocupados, sin dejar procesos
  colgados; reinicio limpio de `pnpm dev` + `docker compose up -d --wait` con
  los cinco health y los dos `execute` respondiendo.

## 2026-11-23 — Puertos declarados en el `.env` de cada proyecto

- Cada microservicio lleva su propio `.env` local (ignorado por Git) con el
  puerto donde escucha: gateway/traductor `127.0.0.1:3000`, auth-service
  `0.0.0.0:3001` (gRPC `50051`), api-viajes `0.0.0.0:3002` (gRPC `50053`) y
  cache-service `0.0.0.0:3004` (gRPC `50052`). El `3003` queda reservado para
  `api-delivery` en la Fase 4. Los cuatro `.env.example` versionados reflejan
  el mismo mapa, de modo que un clone limpio arranca con la misma numeración.
- `scripts/check-ports.mjs` ya no hardcoded los puertos: lee `HOST`, `PORT` y
  `GRPC_PORT` de cada `.env` (o de su `.env.example` si no existe), con los
  defaults de `src/config/env.ts` como último recurso. Así el `.env` de cada
  servicio es la única fuente de verdad y el guard detecta cualquier cambio de
  puerto antes de arrancar. `structure.test.mjs` comprueba los cuatro mapas.
- Los archivos `.env` no se versionan: solo se commitean el guard, la prueba y
  esta bitácora. Sin secretos nuevos ni cambios en la configuración de BD.

## 2026-11-25 — Compuerta de Spec de `020-base-delivery` abierta (borrador)

- El responsable confirmó que, aunque todavía **no existe la base de datos no
  relacional** (MongoDB Atlas `db_delivery`), se avanza con `api-delivery`. Se
  eligió abrir solo la spec, sin plan, tasks ni código de producción.
- **`api-delivery/specs/020-base-delivery/spec.md` creado** (borrador,
  gitignored; el registro versionado es esta entrada). **Compuerta de Spec
  pendiente de aprobación**. Alcance: proyecto pnpm autónomo en `:3003`,
  configuración Zod, cliente `mongodb` con `schemaVersion`/`schema_meta` e
  índices en código, copias de solo lectura de `auth.proto`/`cache.proto`,
  clientes gRPC (solo lectura), verificación local del JWT con JWKS por gRPC,
  motor de reflexión local, pipeline `verifyJwt → authRbac → validate →
  executeMethod` y `/healthz`/`/readyz`.
- **Dependencia bloqueante documentada:** los AC que requieren MongoDB se
  marcan `[BD-PENDIENTE]` y no se cuentan como superados; las pruebas de
  integración se omiten con aviso hasta que exista una BD de **desarrollo**
  (nunca producción ni DW, ADR-0001/Art. 6.2). Mientras tanto se prueban con
  dobles en proceso (AC-016).
- **Propuesta sujeta a aprobación (Q1):** `action` de verificación
  `GET_DELIVERY_CONTEXT` → `Delivery.Contexto.miContexto` para los 9 perfiles,
  con DML `auth-service/db/migrations/013_delivery_actions.sql` y recarga del
  RBAC (Art. 9.5). Quedan abiertas las decisiones Q1…Q8 de la spec (fail-fast,
  variable de pruebas, `schema_meta`, gateway, WS/auditoría y dependencias).
- **Fuera de alcance:** gateway/RPC `Execute` de delivery (hoy `/api/delivery/`
  da `503`), colecciones de negocio, Docker y cualquier escritura en Neon. No
  se han tocado `constitucion.md`, `.proto`, migraciones, `cache-service` ni
  código existente. Siguiente compuerta: aprobación de la Spec para escribir el
  plan.

## 2026-11-25 — Spec de `020-base-delivery` aprobada; Plan abierto (borrador)

- El responsable aprobó la Spec **con las recomendaciones Q1…Q8**; la `spec.md`
  queda marcada como aprobada y las decisiones ya no están abiertas. En
  particular, **Q1** autoriza bajo el Art. 9.5 la `action`
  `GET_DELIVERY_CONTEXT` → `Delivery.Contexto.miContexto` (9 perfiles) y la DML
  `auth-service/db/migrations/013_delivery_actions.sql`, con recarga del RBAC.
- **Artefactos de Plan creados** (gitignored; registro versionado en esta
  entrada): `plan.md`, `data-model.md` y
  `contracts/{http-actions,grpc-consumed,db-migration}.md`. **Compuerta de Plan
  pendiente de aprobación**: no se ha escrito `tasks.md` ni código de
  producción.
- **Diseño desarrollado en el Plan:** arranque fail-fast (Mongo → índices →
  JWKS → `refreshBo` → `listen`); `schemaVersion = 1` y colección
  `schema_meta`; clientes gRPC de solo lectura (`GetJwks`, `GetUserContext`
  disponible, `ResolveAndAuthorizeAction`); `JwtVerifier` con JWKS por gRPC;
  motor de reflexión local; pipeline
  `verifyJwt → authRbac → validate → executeMethod`; DTO estricto para la
  `action` de verificación; `/healthz`/`/readyz` y apagado ordenado.
- **Pruebas:** unitarias y de contrato sin BD (dobles gRPC reales sobre los
  mismos `.proto`); integración condicionada a `MONGODB_TEST_URI` (Q3), omitida
  con aviso mientras no exista Atlas de desarrollo. Los AC `[BD-PENDIENTE]`
  siguen sin contarse como superados.
- **Fronteras confirmadas:** sin `proto/delivery.proto`, sin ruta
  `/api/delivery/execute` en el gateway (Q6), sin WS ni auditoría (Q7), sin
  Docker, sin Neon y sin cambios en `cache-service` ni en `.proto` ajenos.
  Catálogo esperado tras la DML `013`: **45 actions / 131 permisos**.
- Siguiente compuerta: aprobación del Plan para escribir `tasks.md` (T-001 en
  adelante, prueba primero y un commit por tarea).

## 2026-11-25 — Plan de `020-base-delivery` aprobado; Tasks abiertas (borrador)

- El responsable aprobó el Plan (`plan.md`, `data-model.md` y `contracts/`), que
  quedan marcados como aprobados. Se abre **`tasks.md` como borrador**, con la
  compuerta de Tasks **pendiente de aprobación**: **no se ha escrito código de
  producción ni ejecutado ninguna tarea**.
- **17 tareas (T-001…T-017)** en tres bloques: cimientos (andamiaje pnpm,
  configuración Zod, `.proto` ajenos, cliente MongoDB, `schema_meta`, utilidades
  y errores), seguridad/camino de ejecución (clientes gRPC, `JwtVerifier`, motor
  de reflexión, DTO/BO, middlewares, rutas/health y arranque/shutdown) y
  datos/verificación (DML `013`, integración condicionada y cierre de DoD).
  Cada una nombra prueba primero, `FR`/`AC`, dependencias, `[P]` cuando es
  paralelizable y su commit (`feat(delivery): ... [T-00N]`).
- **T-015** es la única tarea fuera de `api-delivery`: la DML ya aprobada
  `auth-service/db/migrations/013_delivery_actions.sql`, con recarga del RBAC en
  `cache-service` y verificación 45 actions / 131 permisos (AC-013).
- **Sin MongoDB:** T-004/T-005/T-014/T-016 conservan criterios
  `[BD-PENDIENTE]`; las pruebas de integración se omiten con aviso si falta
  `MONGODB_TEST_URI` y nunca apuntan a producción ni al DW (Q2/Q3).
- **Fronteras sin cambios:** sin gateway ni RPC `Execute` de delivery, sin
  `.proto` propios, sin WS/auditoría, sin Docker y sin escritura en Neon salvo
  la DML autorizada.
- Siguiente compuerta: aprobación de `tasks.md` para ejecutar T-001 (prueba que
  falla y un commit por tarea).

## 2026-11-25 — T-001: andamiaje de `api-delivery`

- El responsable autorizó arrancar la implementación; `tasks.md` queda aprobado.
- **Prueba primero:** `api-delivery/test/unit/smoke.test.ts` (AC-001/FR-001)
  escrito antes que el proyecto; `pnpm --dir api-delivery exec vitest run
  test/unit/smoke.test.ts` falló con `Command "vitest" not found` (rojo).
- **Cambio:** proyecto pnpm autónomo en `api-delivery/` con `package.json`
  (ESM, Node ≥22, pnpm 12.21.0, stack aprobado en Q8: Fastify 5, `mongodb` 7.9.1,
  gRPC, `jose`, `pino`, Zod; sin workspaces ni dependencias locales), lockfile,
  `tsconfig.json` strict, ESLint, Prettier, Vitest, `.gitignore` y `.env` ignorado.
  `pnpm-workspace.yaml` declara `onlyBuiltDependencies` (`esbuild`, `protobufjs`)
  porque pnpm 12 exige aprobar los scripts de build. `src/lib/service.ts` expone
  `SERVICE_NAME`, que usará el logger (T-006). Sin Docker, `.env` ni secretos.
- **Verificación:** `pnpm test` **3/3**, `pnpm run typecheck`, `pnpm run lint` y
  `pnpm run format` en verde. Sin BD, sin gRPC y sin cambios en otros servicios.
- Siguiente tarea: T-002 (configuración Zod y `.env.example`).

## 2026-11-25 — T-002: configuración Zod y `.env.example`

- **Prueba primero:** `api-delivery/test/unit/env.test.ts` (AC-002/FR-002)
  escrito primero; `pnpm test` falló con `Cannot find module
  '../../src/config/env.js'` (rojo).
- **Cambio:** `src/config/env.ts` carga `.env` con dotenv y valida con Zod una
  configuración inmutable: HOST/PORT (3003), direcciones y timeouts gRPC de auth
  y cache, `JWT_ISSUER`/`JWT_AUDIENCE` obligatorias, `MONGODB_URI`, `MONGODB_DB`
  (`db_delivery`), pool/timeout y `MONGODB_TEST_URI` opcional. `ConfigError`
  nombra la variable sin imprimir valores. `.env.example` documenta todo sin
  secretos y hace constar que **no existe `DATABASE_URL`** (sin Neon).
- **Verificación:** `pnpm test` **10/10**, `typecheck`, `lint` y `format` en
  verde. La configuración nunca expone valores sensibles ni acepta variables
  de PostgreSQL. Sin BD, sin gRPC y sin cambios en otros servicios.
- Siguiente tarea: T-003 (copias de `.proto` y carga en runtime).

## 2026-11-25 — T-003: copias de `.proto` y carga en runtime

- **Prueba primero:** `api-delivery/test/contract/proto-loading.test.ts`
  (FR-005/AC-012) escrito antes que los módulos; `pnpm run test:contract` falló
  con `Cannot find module '../../src/grpc/authProto.js'` (rojo).
- **Cambio:** `scripts/sync-proto.sh` y `pnpm run proto:sync` copian `auth.proto`
  (dueño `auth-service`) y `cache.proto` (dueño `cache-service`) a
  `api-delivery/proto/` como copias byte-idénticas y de solo lectura.
  `src/grpc/proto.ts` y `src/grpc/authProto.ts` cargan los contratos en runtime
  con `@grpc/proto-loader` (`keepCase`, `longs`/`enums` como `Number`) y los tipan
  a mano; el módulo de caché no declara los RPC de escritura ni la credencial
  interna. No se edita ningún `.proto` ajeno y no se crea uno propio.
- **Verificación:** unitarias **10/10**, contrato **3/3**, `typecheck`, `lint` y
  `format` en verde. Sin BD y sin cambios en otros servicios.
- Siguiente tarea: T-004 (cliente MongoDB).

## 2026-11-25 — T-004: cliente MongoDB

- **Prueba primero:** `api-delivery/test/unit/database.test.ts` (FR-003/AC-003)
  escrito antes del módulo; `pnpm test` falló con `Cannot find module
  '../../src/database/Database.js'` (rojo).
- **Cambio:** `src/database/Database.ts` encapsula el driver oficial `mongodb`
  con `connect`/`ping`/`db`/`collection`/`close`, pool (`maxPoolSize`) y timeout
  de selección configurables; connect y close idempotentes y un `factory` inyectable
  para probar sin Atlas. Sin ORM y sin importar nada de PostgreSQL/Neon.
- **Verificación:** unitarias **13/13**, `typecheck`, `lint` y `format` en verde.
  El `ping` real contra MongoDB queda `[BD-PENDIENTE]` (T-016).
- Siguiente tarea: T-005 (`schemaVersion` e índices en código).

## 2026-11-25 — T-005: versión de esquema e índices en código

- **Prueba primero:** `api-delivery/test/unit/schema-version.test.ts`
  (FR-004/AC-003/AC-014) escrito antes del módulo; `pnpm test` falló con
  `Cannot find module '../../src/lib/schemaVersion.js'` (rojo).
- **Cambio:** `src/lib/schemaVersion.ts` fija `SCHEMA_VERSION = 1` y declara en
  código el índice único de `schema_meta` y su documento (`_id: 'delivery'`,
  `schemaVersion`, `estado: 'ACTIVO'`, `createdAt`, `updatedAt` ISO-8601 UTC)
  mediante un `upsert` idempotente. El documento no lleva `email` porque es
  metadata técnica (Art. 2.3). Sin migraciones destructivas.
- **Verificación:** unitarias **16/16**, `typecheck`, `lint` y `format` en verde.
  La comprobación real en Atlas queda `[BD-PENDIENTE]` para T-016.
- Siguiente tarea: T-006 (utilidades transversales y errores).

## 2026-11-25 — T-006: utilidades transversales y errores

- **Prueba primero:** `api-delivery/test/unit/problem.test.ts` (FR-011/NFR-003)
  escrito antes de los módulos; `pnpm test` falló con `Cannot find module
  '../../src/errors/ErrorNegocio.js'` (rojo).
- **Cambio:** `src/errors/ErrorNegocio.ts` y `src/lib/{problem,requestId,context,logger}.ts`
  fijan los códigos estables (`AUTH_TOKEN_INVALID`, `FORBIDDEN`,
  `VALIDATION_ERROR`, `CACHE_UNAVAILABLE`, `SERVICE_NOT_READY`,
  `INTERNAL_ERROR`, `BAD_REQUEST`) y su HTTP, el cuerpo `problem+json` sin
  detalles internos en 500, el `x-request-id` seguro, los tipos `UserContext`,
  `AccessClaims` y `TokenClaims`, y el logger pino con redacción de secretos.
- **Verificación:** unitarias **25/25**, `typecheck`, `lint` y `format` en verde.
  `UserContext` no incluye `Idempotency-Key` (fuera de alcance en `020`).
- Siguiente tarea: T-007 (cliente `auth-service`).

## 2026-11-25 — T-007: cliente gRPC de `auth-service`

- **Prueba primero:** `api-delivery/test/contract/auth-client.test.ts`
  (FR-006/AC-004/Q5) escrito antes del cliente; `pnpm run test:contract` falló
  con `Cannot find module '../../src/grpc/AuthClient.js'` (rojo).
- **Cambio:** `src/grpc/AuthClient.ts` expone `getJwks` y `getUserContext` sobre
  un servidor gRPC real en pruebas, con deadline configurado, metadata
  `x-request-id` y cierre del canal. `getUserContext` queda disponible desde
  `020` pero **sin cablear** en ningún BO hasta `021` (Q5). Sin HTTP entre
  servicios y sin par de claves propio.
- **Verificación:** unitarias **25/25**, contrato **6/6** (JWKS, contexto,
  propagación de metadata y `DEADLINE_EXCEEDED`), `typecheck`, `lint` y `format`
  en verde. Sin BD y sin cambios en `auth-service`.
- Siguiente tarea: T-008 (cliente de `cache-service`).

## 2026-11-25 — T-008: cliente de `cache-service`

- **Prueba primero:** `api-delivery/test/contract/cache-client.test.ts`
  (FR-006/AC-006…AC-008) escrito antes del cliente; `pnpm run test:contract`
  falló con `Cannot find module '../../src/grpc/CacheClient.js'` (rojo).
- **Cambio:** `src/grpc/CacheClient.ts` expone solo `resolveAndAuthorize` con
  deadline y metadata `x-request-id`; no declara `RevokeToken`,
  `RevokeUserTokens` ni `ReloadPermissions`, no guarda credencial interna y no
  mantiene mapas RBAC ni revocaciones en RAM (Art. 3.7/NFR-002).
- **Verificación:** unitarias **25/25**, contrato **12/12** (descriptor `OK`,
  los tres `reason`, fallo de transporte y ausencia de RPC de escritura),
  `typecheck`, `lint` y `format` en verde.
- Siguiente tarea: T-009 (`JwtVerifier` con JWKS por gRPC).

## 2026-11-25 — T-009: verificación local del JWT

- **Prueba primero:** `api-delivery/test/unit/jwt-verifier.test.ts`
  (FR-007/AC-004/AC-005) escrito antes del módulo; `pnpm test` falló con
  `Cannot find module '../../src/services/JwtVerifier.js'` (rojo).
- **Cambio:** `src/services/JwtVerifier.ts` obtiene el JWKS por gRPC al crear el
  verificador (fail-fast), cachea las claves, valida EdDSA/`iss`/`aud`/exp y
  extrae `TokenClaims`. Ante un `kid` desconocido refresca una sola vez. Los
  tokens inválidos se traducen a `ErrorNegocio.tokenInvalid()` (401). Sin par de
  claves propio y sin HTTP entre servicios.
- **Verificación:** unitarias **29/29**, `typecheck`, `lint` y `format` en verde;
  contrato sigue en **12/12**. Sin BD y sin cambios en `auth-service`.
- Siguiente tarea: T-010 (motor de reflexión local).

## 2026-11-25 — T-010: motor de reflexión local

- **Prueba primero:** `api-delivery/test/unit/security.test.ts` (FR-008/AC-010/AC-011)
  y sus fixtures (BO de prototipo, BO con método flecha y auxiliar loader)
  escritos antes del módulo; `pnpm test` falló con `Cannot find module
  '../../src/security/Security.js'` (rojo).
- **Cambio:** `src/security/Security.ts` implementa `refreshBo()` (escaneo en
  PascalCase de `src/bo/<Subsistema>/<Clase>.ts`, `BoMap`/`ClaseCache`) y
  `executeMethod()`: valida `^[A-Za-z0-9]+$`, bloquea `constructor`, exige método
  propio del prototipo y ejecuta `new Clase(db, userContext)`. Las validaciones
  ocurren antes de cualquier `import()`. No contiene RBAC local, revocaciones ni
  `request`/`reply` de Fastify.
- **Verificación:** unitarias **36/36**, contrato **12/12**, `typecheck`, `lint` y
  `format` en verde. Sin BD y sin cambios en otros servicios.
- Siguiente tarea: T-011 (DTO y BO de verificación).

## 2026-11-25 — T-011: DTO y BO de verificación

- **Prueba primero:** `api-delivery/test/unit/actions.test.ts` y
  `test/unit/contexto.test.ts` (FR-010/AC-009/AC-010/AC-011) escritos antes de
  los módulos; `pnpm test` falló con `Cannot find module
  '../../src/dtos/actions.js'` y `'../../src/bo/Delivery/Contexto.js'` (rojo).
- **Cambio:** `src/dtos/actions.ts` registra solo `GET_DELIVERY_CONTEXT` con
  `z.strictObject({})` y expone `schemaFor`; `src/bo/Delivery/Contexto.ts`
  implementa `miContexto()` como método propio del prototipo y devuelve
  `{ userId, perfiles, requestId }` desde el `UserContext`. Sin consultas a
  MongoDB ni llamadas a `GetUserContext` en el camino caliente (Q5).
- **Verificación:** unitarias **43/43**, `typecheck`, `lint` y `format` en verde.
  El motor de T-010 registra `Delivery_Contexto` y ejecuta el BO con un doble de
  BD que falla si se consulta. Sin BD real y sin cambios en otros servicios.
- Siguiente tarea: T-012 (middlewares del pipeline).

## 2026-11-25 — T-012: middlewares del pipeline

- **Prueba primero:** `api-delivery/test/unit/middlewares.test.ts`
  (FR-009/FR-011/AC-005…AC-009) escrito antes de los módulos; `pnpm test` falló
  con `Cannot find module '../../src/middlewares/authRbac.js'` (rojo).
- **Cambio:** `src/middlewares/verifyJwt.ts` verifica el token localmente y fija
  `userContext`/`accessClaims`; `authRbac.ts` resuelve la `action` por gRPC con
  `x-request-id`, mapea `REVOKED` → 401, `FORBIDDEN`/`UNKNOWN_ACTION` → 403 y
  fallo de transporte → 503 (`CACHE_UNAVAILABLE`), fijando el descriptor del
  response; `validate.ts` aplica el esquema Zod estricto por `action` y bloquea
  las `actions` sin registro con 500. Orden estricto JWT → RBAC → validación;
  sin mapas RBAC locales ni auditoría (Q7).
- **Verificación:** unitarias **50/50**, `typecheck`, `lint` y `format` en verde.
  Sin BD y sin cambios en otros servicios.
- Siguiente tarea: T-013 (rutas HTTP y composition root).

## 2026-11-25 — T-013: rutas HTTP y composition root

- **Prueba primero:** `api-delivery/test/unit/app.test.ts` (FR-009/FR-012/AC-005…AC-011/AC-017)
  escrito antes de los módulos; `pnpm test` falló con `Cannot find module
  '../../src/app.js'` (rojo).
- **Cambio:** `src/app.ts` construye el grafo de forma síncrona (JWT cargado por
  `index.ts`), adopta/genera `x-request-id` y traduce errores a
  `application/problem+json`. `src/routes/routes.ts` expone `POST /execute` con
  los tres `preHandler` en orden y responde `{ ok: true, data }`;
  `src/routes/health.ts` expone `/healthz` y un `/readyz` ligado al estado
  compartido (mongo/índices/JWKS). Sin WebSocket, auditoría, `Idempotency-Key`
  ni `/api/delivery/` propio (Q6/Q7).
- **Verificación:** unitarias **63/63**, contrato **12/12**, `typecheck`, `lint` y
  `format` en verde. El gateway no se modifica y sigue respondiendo `503` en
  `/api/delivery/execute`. Sin BD real.
- Siguiente tarea: T-014 (arranque fail-fast y apagado ordenado).

## 2026-11-25 — T-014: arranque fail-fast y apagado ordenado

- **Prueba primero:** `api-delivery/test/unit/index.test.ts` (FR-013/AC-003/AC-004/AC-015/Q2)
  escrito antes del módulo; `pnpm test` falló con `Cannot find module
  '../../src/index.js'` (rojo).
- **Cambio:** `src/index.ts` expone `startServer()` inyectable: config →
  `db.connect`/`ping`/`ensureIndexes` → `getJwks` → `JwtVerifier` →
  `security.refreshBo()` → `buildApp()` → `listen()`; `readiness` se activa solo
  tras escuchar. Cualquier fallo previo cierra Mongo y propaga (exit ≠ 0).
  `createShutdown()` cierra HTTP → canales gRPC → Mongo una sola vez ante
  `SIGTERM`/`SIGINT`, con `exit(0)` y sin repetir el cierre.
- **Verificación:** unitarias **68/68**, contrato **12/12**, `typecheck`, `lint` y
  `format` en verde. El cierre de MongoDB real queda `[BD-PENDIENTE]` (T-016).
- Siguiente tarea: T-015 (DML RBAC de `GET_DELIVERY_CONTEXT`).

## 2026-11-25 — T-015/T-016 pausados y T-017: documentación y cierre parcial

- **Decisión del responsable (2026-11-25):** no hay cluster MongoDB Atlas de
  desarrollo, por lo que **no se escribe ni aplica** la DML
  `013_delivery_actions.sql`, no se recarga `cache-service` y no se ejecuta
  ninguna migración o conexión a BD. Queda anulada la elección previa de
  "aplicar en desarrollo y recargar". T-015 y T-016 quedan en espera de BD.
- **Prueba primero:** `api-delivery/test/unit/dod.test.ts` (FR-015/AC-001/AC-017/
  DoD) escrito antes del README; `pnpm test` falló con `ENOENT ... README.md`
  (rojo).
- **Cambio:** `api-delivery/README.md` documenta arranque, `.env.example`,
  `GET_DELIVERY_CONTEXT`, contrato `POST /execute`, limitaciones del gateway
  (`/api/delivery/execute` → 503), humo manual en `127.0.0.1:3003`, *Constitution
  Check*, *Impacto en DW* y el checklist del §8 de `agent.md`. Los AC-003, AC-004
  (parte Mongo), AC-013, AC-014, AC-015 (cierre Mongo) y AC-016 se dejan
  explícitamente sin tachar como `[BD-PENDIENTE]`/pendientes de T-015; el humo
  manual queda documentado pero **no ejecutado**. Se añade `!README.md` a
  `api-delivery/.gitignore` (el resto de Markdown sigue siendo local) para que
  la documentación de entrega quede versionada.
- **Verificación:** unitarias **72/72** (incluye la nueva prueba documental),
  contrato **12/12**, `typecheck`, `lint` y `format` en verde. Sin SQL, sin
  migraciones, sin conexión a Atlas y sin cambios en `auth-service` ni
  `cache-service`.
- **Pendiente:** T-015 (DML RBAC y recarga) y T-016 (integración condicionada);
  el cierre total de la spec 020 no se declara hasta que exista BD de desarrollo.

## 2026-11-25 — Fase 5: spec 040 redactada (compuerta de Spec abierta)

- **Requerimiento del responsable:** avanzar `etl-worker` (Data Warehouse) sin
  warehouse disponible, con el mismo rigor SDD y sin tocar BD real.
- **Decisiones Q1…Q5 aprobadas por el responsable:** Python 3.12 + `uv` +
  `pytest`/`ruff`/`mypy`; alcance base + `dry-run` sin escribir en el DW;
  fuentes Neon OLTP y conector Atlas preparado con dobles; checkpoints en JSON
  local (dry-run) y tabla `etl.etl_checkpoint` propuesta (real); homologación
  1:1 de estados decidida en el ETL.
- **Borrador:** `etl-worker/specs/040-base-etl/spec.md`. No hay `plan.md`,
  `tasks.md` ni código de producción. El `dry-run` no exige DSNs y no abre
  conexiones a Neon, Atlas ni DW; la carga real y sus AC quedan
  `[DW-PENDIENTE]`.
- **Estado:** compuerta de Spec abierta; **esperando aprobación del borrador**
  para redactar `plan.md`. Sin migraciones, sin conexiones y sin cambios en los
  servicios operativos.

## 2026-11-25 — Spec 040 aprobada; plan redactado (compuerta de Plan abierta)

- **Compuerta de Spec cerrada:** el responsable aprobó
  `etl-worker/specs/040-base-etl/spec.md` con Q1…Q5.
- **Plan redactado:** `etl-worker/specs/040-base-etl/plan.md` y
  `data-model.md` (borrador). Incluye Constitution Check artículo por artículo,
  *Impacto en DW* y la excepción documentada del Art. VII.1 (sin Docker) y del
  Art. IX.6 (avance de Fase 5 autorizado explícitamente).
- **Diseño:** `dry-run` por defecto con dobles y sin DSNs obligatorios;
  extracción por tupla `(updated_at, id)`, snapshot completo para los dos
  catálogos sin marca; homologación 1:1 en `transform/states.py`; checkpoint
  atómico; DDL `001_dw_star.sql` **propuesto, no aplicado**.
- **Estado:** compuerta de Plan abierta; **esperando aprobación para escribir
  `tasks.md`**. Sin código, sin migraciones y sin conexiones a DW/OLTP/Atlas.

## 2026-11-25 — Plan aprobado; tasks de 040 redactadas (compuerta de Tasks abierta)

- **Compuerta de Plan cerrada:** el responsable aprobó `plan.md` y
  `data-model.md` de 040.
- **`tasks.md` redactado** (borrador): T-001…T-013 en cinco bloques, con prueba
  roja antes de cada implementación, trazabilidad FR/AC, un commit por tarea
  (salvo T-013, solo verificación) y marcadores `[DW-PENDIENTE]` para la carga
  real.
- **Estado:** compuerta de Tasks abierta; **esperando aprobación para escribir
  código de producción**. No se ha ejecutado DDL ni se ha conectado a Neon,
  Atlas ni DW.

- **Compuerta de Tasks cerrada (2026-11-25):** el responsable aprobó
  `tasks.md`. Se inicia la implementación con un commit por tarea, sin DDL,
  sin migraciones y sin conexiones a Neon, Atlas ni DW.

## 2026-11-25 — T-001: andamiaje Python del etl-worker

- **Prueba primero:** `etl-worker/test/unit/smoke.test.py` (FR-001/AC-001)
  escrito antes del paquete; `pytest` falló con `ModuleNotFoundError:
  etl_worker` (rojo).
- **Cambio:** proyecto Python 3.12 autónomo con `pyproject.toml` (`uv`,
  pytest, ruff, mypy strict), `uv.lock`, `.python-version`, `.gitignore` y
  `src/etl_worker/__init__.py`. Sin workspaces ni dependencias locales
  compartidas; sin conexiones a BD ni al DW.
- **Verificación:** `uv sync` instaló el entorno; `pytest` **2/2**, `ruff check`
  y `mypy --strict src` en verde.
- Siguiente tarea: T-002 (configuración fail-fast y `.env.example`).

## 2026-11-25 — T-002: configuración fail-fast y `.env.example`

- **Prueba primero:** `etl-worker/test/unit/config.test.py` (FR-002/AC-002/
  AC-003/AC-017) escrito antes de los módulos; `pytest` falló con
  `ModuleNotFoundError: etl_worker.config` (rojo).
- **Cambio:** `config.py` valida con `pydantic` al arrancar; `ConfigError`
  nombra las variables ausentes o inválidas **sin imprimir valores**. El
  `dry-run` no exige DSNs; definir `DW_DSN` en `040` aborta con «carga real no
  disponible sin DW» sin abrir conexión. `errors.py` tipa los errores y
  `.env.example` documenta todas las variables sin credenciales.
- **Verificación:** `pytest` **7/7**, `ruff check` y `mypy --strict src` en
  verde. Sin conexiones a BD ni al DW.
- Siguiente tarea: T-003 (catálogo de queries y extractor Neon).

## 2026-11-25 — T-003: catálogo de queries y extractor Neon

- **Prueba primero:** `test/unit/queries.test.py` y
  `test/unit/neon_extractor.test.py` (FR-003/FR-006/AC-004/AC-009) escritos
  antes de los módulos; `pytest` falló con `ModuleNotFoundError:
  etl_worker.queries` / `etl_worker.extract` (rojo).
- **Cambio:** `queries.yaml` con ocho consultas `SELECT` parametrizadas; se
  escribe como JSON (subconjunto válido de YAML 1.2) para conservar el catálogo
  del Art. 2.5 sin añadir una dependencia fuera de NFR-003. `queries.py` valida
  definiciones, el mayor `$n` frente a `params` y ausencia de DML/DDL con
  límites de palabra (no confunde `updated_at` con `UPDATE`). `extract/neon.py`
  usa tupla `(updated_at, id)`, tipa el id (`uuid`/`int`) y orden fijo; los
  catálogos sin marca se leen completos. Sin ORM y sin prepared statements.
- **Verificación:** `pytest` **16/16**, 1 integración **omitida** sin
  `OLTP_TEST_DSN` (`s`), `ruff check` y `mypy --strict src` en verde. Sin
  conexiones a Neon, Atlas ni DW.
- Siguiente tarea: T-004 (conector Atlas con doble en memoria).

## 2026-11-25 — T-004: conector Atlas de solo lectura

- **Prueba primero:** `test/unit/atlas_extractor.test.py` (FR-004/AC-010)
  escrito antes del módulo; `pytest` falló con `ModuleNotFoundError:
  etl_worker.extract.atlas` (rojo).
- **Cambio:** `extract/atlas.py` expone únicamente `find`, ordena por
  `(updatedAt, _id)`, filtra por tupla cuando hay marca y normaliza `_id` a
  cadena. Una colección ausente devuelve cero filas («sin cambios»), sin
  excepción. `db_delivery` queda como base por defecto; no se modela ninguna
  colección de negocio todavía.
- **Verificación:** `pytest` **20/20**, 2 integraciones **omitidas** sin
  `ATLAS_TEST_URI`/`OLTP_TEST_DSN`, `ruff check` y `mypy --strict src` en verde.
  Sin conexiones a Atlas, Neon ni DW.
- Siguiente tarea: T-005 (checkpoint atómico y reintento).

## 2026-11-25 — T-005: checkpoint atómico y reintento

- **Prueba primero:** `test/unit/checkpoint.test.py` (FR-007/AC-005) escrito
  antes del módulo; `pytest` falló con `ModuleNotFoundError:
  etl_worker.checkpoint` (rojo).
- **Cambio:** `checkpoint.py` guarda por `(source, entity)` con
  `{ watermark, lastId, rows, updatedAt }`, lectura inicial sin marca,
  comparación monotónica (no retrocede) y escritura atómica temporal +
  `os.replace`. Un fallo al reemplazar deja el archivo anterior y lanza
  `CheckpointError`.
- **Verificación:** `pytest` **25/25**, 2 integraciones omitidas, `ruff check`
  y `mypy --strict src` en verde. Sin conexiones a BD ni al DW.
- Siguiente tarea: T-006 (homologación de estados y email normalizado).

## 2026-11-25 — T-006: homologación de estados y email normalizado

- **Prueba primero:** `test/unit/transform_states.test.py` y
  `test/unit/transform_persona.test.py` (FR-009/FR-011/AC-006/AC-008) escritos
  antes de los módulos; `pytest` falló con `ImportError` de los nuevos errores y
  módulos (rojo).
- **Cambio:** `transform/states.py` aplica el mapa 1:1 de siete estados y lanza
  `EstadoNoHomologadoError` ante tipos o valores no contemplados, sin inventar
  valores. `transform/persona.py` normaliza `email` a minúsculas y valida su
  forma sin imprimirlo en el error. Ningún servicio operativo se modifica.
- **Verificación:** `pytest` **42/42**, 2 integraciones omitidas, `ruff check`
  y `mypy --strict src` en verde. Sin conexiones a BD ni al DW.
- Siguiente tarea: T-007 (transformación de dimensiones).

## 2026-11-25 — T-007: transformación de dimensiones

- **Prueba primero:** `test/unit/transform_dimensions.test.py` (FR-008/FR-010/
  AC-006/AC-007) escrito antes de los módulos; `pytest` falló con
  `ModuleNotFoundError: etl_worker.transform.decimales` (rojo).
- **Cambio:** `transform/geografia.py`, `flota.py`, `persona.py`, `states.py` y
  `decimales.py` construyen `dim_persona`, `dim_geografia`, `dim_conductor`,
  `dim_vehiculo` y `dim_estado` con llaves naturales, `email` normalizado,
  baja lógica conservada y calificaciones/medidas como `Decimal`. Se rechaza
  `float` y cualquier campo ausente con `TransformError`.
- **Verificación:** `pytest` **51/51**, 2 integraciones omitidas, `ruff check`
  y `mypy --strict src` en verde. Sin conexiones a BD ni al DW.
- Siguiente tarea: T-008 (transformación de hechos).

## 2026-11-25 — T-008: transformación de hechos

- **Prueba primero:** `test/unit/transform_facts.test.py` (FR-008/FR-009/
  FR-010/AC-007/AC-008) escrito antes de los módulos; `pytest` falló con
  `ModuleNotFoundError: etl_worker.transform.pagos` (rojo). La prueba del
  catálogo se amplió para exigir la nueva query `usuario_email`.
- **Cambio:** `transform/viajes.py` y `transform/pagos.py` construyen
  `fact_viaje` y `fact_pago` con llaves naturales, FK por email normalizado y
  estado homologado; todos los montos/tasas son `Decimal` y un `float` se
  rechaza. Se añadió `usuario_email` a `queries.yaml` para resolver al
  pasajero sin escribir en Neon (solo `SELECT`).
- **Verificación:** `pytest` **58/58**, 2 integraciones omitidas, `ruff check`
  y `mypy --strict src` en verde. Sin conexiones a BD ni al DW.
- Siguiente tarea: T-009 (sink `dry-run` y orquestación CLI).

## 2026-11-25 — T-009: sink `dry-run` y orchestración CLI

- **Prueba primero:** `test/unit/dry_run.test.py` y `test/unit/run.test.py`
  (FR-005/AC-003/AC-004/AC-005/AC-007/AC-017) escritos antes de los módulos;
  `pytest` falló con `ModuleNotFoundError: etl_worker.load` / `etl_worker.run`
  (rojo).
- **Cambio:** `load/dry_run.py` escribe JSONL por entidad con `Decimal` como
  cadena, fechas ISO y UUID como texto, usando temporal + `replace`.
  `run.py` extrae todas las entidades, transforma **todo** antes de escribir y
  solo luego avanza los checkpoints, de modo que un fallo no duplica filas.
  `cli.py`/`__main__.py` exponen `python -m etl_worker --dry-run [--entity …]`
  con fuentes vacías (sin I/O). Se añadió `hatchling` como backend de build
  para que el paquete sea importable en el entorno de `uv` (no es una
  dependencia de ejecución ni se conecta a BD).
- **Verificación:** `pytest` **67/67**, 2 integraciones omitidas, `ruff check`
  y `mypy --strict src` en verde. Humo local: `NODE_ENV=test uv run python -m
  etl_worker --dry-run --entity persona` terminó con código 0 y creó
  `output/persona.jsonl` vacío; sin DW, sin DSNs y sin conexiones.
- Siguiente tarea: T-010 (logs JSON, señales y apagado ordenado).

## 2026-11-25 — T-010: logs JSON, señales y fallo de arranque

- **Prueba primero:** `test/unit/logging.test.py` y `test/unit/cli.test.py`
  (FR-014/FR-015/AC-014/AC-015/AC-017) escritos antes de los módulos;
  `pytest` falló con `ModuleNotFoundError: etl_worker.logging` /
  `etl_worker.shutdown` (rojo).
- **Cambio:** `logging.py` emite una línea JSON por entidad con `runId`, `ts`,
  `level`, `entity`, `watermark`, `rows` y `mode=dry-run`, y redacta URIs,
  correos y secretos antes de imprimir. `shutdown.py` instala `SIGINT`/`SIGTERM`
  con `Apagado` idempotente que cierra una sola vez y sale con código 0.
  `run.py` registra un evento por entidad ya persistida; `cli.py` instala los
  manejadores durante la corrida y los restaura al terminar. `DW_DSN` sigue
  abortando en `load_config` sin abrir conexión.
- **Verificación:** `pytest` **70/70**, 2 integraciones omitidas, `ruff check` y
  `mypy --strict src` en verde. Humo local: `NODE_ENV=test uv run python -m
  etl_worker --dry-run --entity persona` terminó con código 0 y emitió JSON con
  `mode=dry-run`; una llamada directa a `Logger.evento` con DSN y correo mostró
  ambos como `[REDACTADO]`. Sin conexiones a Neon, Atlas ni DW.
- Siguiente tarea: T-011 (DDL propuesto del DW, nunca aplicado).

## 2026-11-25 — T-011: DDL propuesto del esquema estrella

- **Prueba primero:** `test/unit/ddl.test.py` (FR-012/AC-011/AC-017) escrito
  antes del SQL; `pytest` falló con `FileNotFoundError` para
  `db/migrations/001_dw_star.sql` (rojo).
- **Cambio:** `db/migrations/001_dw_star.sql` versiona, sin aplicar, el esquema
  `etl` y ocho tablas (`etl_checkpoint`, cinco dimensiones y dos hechos) con
  `CREATE SCHEMA/TABLE IF NOT EXISTS`, llaves naturales, FK y tipos `NUMERIC`,
  `TIMESTAMPTZ` y `boolean`. El `INSERT ... ON CONFLICT` para el loader queda
  documentado como comentario `[DW-PENDIENTE]`: no hay DML ejecutable. No se
  tocó `db/init.sql` ni `db/schema.dbml`.
- **Verificación:** `pytest` **77/77**, 2 integraciones omitidas, `ruff check` y
  `mypy --strict src` en verde. La suite lee el SQL como texto, monkeypatchea
  `psycopg.connect` para fallar si se intenta conectar y comprueba que ningún
  módulo de producción abre el DDL. **DDL no aplicado**; requiere aprobación
  explícita y un DW disponible.
- Siguiente tarea: T-012 (documentación y DoD parcial).

## 2026-11-25 — T-012: documentación y DoD parcial de 040

- **Prueba primero:** `test/unit/dod.test.py` (FR-016/FR-017/AC-001/AC-016/
  AC-017) escrito antes de los archivos; `pytest` falló con `ENOENT` para
  `etl-worker/README.md` (rojo).
- **Cambio:** `README.md` documenta el modo `dry-run`, las nueve entidades de
  Neon, el conector Atlas de solo lectura, los comandos de verificación y la
  omisión de integraciones sin `OLTP_TEST_DSN`/`ATLAS_TEST_URI`. Marca
  `[DW-PENDIENTE]` la carga real, AC-012, AC-013 y el DDL no aplicado.
  `.gitignore` excluye entorno, cachés, `output/` y `.etl/`; `.env.example`
  aclara que no se guarden credenciales y que `DW_DSN` aborta sin conectar.
- **Verificación:** `pytest` **83/83**, 2 integraciones omitidas, `ruff check` y
  `mypy --strict src` en verde. El test de producción confirma que solo
  `config.py` menciona `DW_DSN` (para fallar temprano) y que ningún módulo
  llama a `psycopg.connect` ni abre `001_dw_star.sql`.
- **Cierre parcial:** Fase 5 queda implementada hasta el `dry-run`; el DW, la
  carga real y AC-012/AC-013 siguen `[DW-PENDIENTE]`. Siguiente: T-013
  (verificación final, sin commit).

## 2026-11-26 — api-delivery: variables de entorno alineadas con .env

- **Prueba primero:** se ajustaron `test/unit/env.test.ts`,
  `test/unit/database.test.ts`, `test/unit/app.test.ts` y `test/unit/dod.test.ts`
  a los nombres del `.env` entregado para Atlas; `vitest` falló con 8 pruebas
  (`ConfigError: MONGODB_URI ... undefined`) antes del cambio (rojo).
- **Cambio:** `src/config/env.ts` y `src/database/Database.ts` leen ahora
  `MONGO_URI` y `MONGO_DB_NAME`, los nombres que realmente trae `.env`.
  Se completó `.env` con `JWT_ISSUER` y `JWT_AUDIENCE` copiados de
  `auth-service/.env` sin imprimir valores (verificado que coinciden).
  `.env.example` y `README.md` quedan actualizados; `MONGODB_TEST_URI` se
  conserva como opcional de integración porque no está en `.env`.
- **Verificación:** `vitest` **73/73** unitarias y **12/12** de contrato;
  `typecheck`, `lint`, `format` y `build` en verde. `.env` sigue ignorado y no
  trackeado. No se inició el servicio ni se conectó a Atlas.
- Siguiente: levantar `auth-service`/`cache-service` (gRPC `:50051`/`:50052`)
  y después `pnpm --dir api-delivery run dev` para el humo real.

## 2026-11-26 — Patrón payroll: conexión BD en cache-service

- **Prueba primero:** `test/unit/database.test.ts` importó `createPool` desde
  `src/config/database.ts` y falló con `Cannot find module` (rojo).
- **Cambio:** nuevo `src/config/database.ts` con `DatabaseConfig` y `createPool`;
  `Database.ts` recibe el `Pool` ya creado (acepta la configuración directa solo
  para los arneses de integración existentes); `index.ts` hace el cableado.
- **Verificación:** 44/44 unitarias, `typecheck`, `lint` y `format` en verde.

## 2026-11-26 — Patrón payroll: conexión BD en auth-service

- **Prueba primero:** `test/unit/database.test.ts` falló con
  `Cannot find module '../../src/config/database.js'` (rojo).
- **Cambio:** nuevo `src/config/database.ts` con `createPool`; `Database.ts`
  recibe el pool y delega `query`/`ping`/`transaction`; `index.ts` cablea
  `new Database(createPool(config))`.
- **Verificación:** 117/117 unitarias, `typecheck` y `lint` en verde; Prettier
  limpio en los archivos tocados. El `prettier --check .` global sigue marcando
  `src/services/executeAction.ts`, desformateado ya en `HEAD` y ajeno a esta tarea.

## 2026-11-26 — Patrón payroll: conexión BD en api-viajes

- **Prueba primero:** `test/unit/database.test.ts` falló con
  `Cannot find module '../../src/config/database.js'` (rojo).
- **Cambio:** nuevo `src/config/database.ts` con `createPool`; `Database.ts`
  recibe el pool y delega `query`/`ping`/`transaction`; `index.ts` cablea
  `new Database(createPool(config))`.
- **Verificación:** 261/261 unitarias, `typecheck` y `lint` en verde; Prettier
  limpio en los archivos tocados. `src/grpc/server.ts` y
  `src/services/executeAction.ts` ya estaban desformateados en `HEAD`.

## 2026-11-26 — Patrón payroll: conexión BD en api-delivery

- **Prueba primero:** `test/unit/database.test.ts` importó `createClient` desde
  `src/config/database.ts` y falló con `Cannot find module` (rojo).
- **Cambio:** nuevo `src/config/database.ts` con `createClient`,
  `createConnection` (`{ client, dbName }`) y el `MongoClientFactory`;
  `Database.ts` consume esa conexión (acepta la configuración directa para los
  dobles de prueba); `index.ts` cablea `createDatabase(createConnection(config))`.
- **Verificación:** 75/75 unitarias, 12/12 de contrato, `typecheck`, `lint` y
  `format` en verde. Sin conexión real a Atlas durante las pruebas.

## 2026-11-26 — Esquema no relacional en `db/`

- **Cambio:** nuevo `db/schema.mongodb.dbml` junto a `db/schema.dbml`. Documenta
  la colección técnica `schema_meta` de `api-delivery` (campos, enum documental,
  índice `schema_meta_id` y la convención para colecciones futuras `021+`).
- **Fuente:** `api-delivery/src/lib/schemaVersion.ts` y
  `api-delivery/specs/020-base-delivery/data-model.md`. No es DDL: los índices
  reales siguen declarados en código y no se crearon colecciones nuevas.
- **Verificación:** 10 comprobaciones cruzadas contra el código, llaves
  balanceadas y `git diff --check` limpio.

## 2026-11-26 — Mongo solo de delivery: limpieza de datos duplicados

- **Criterio de propiedad:** PostgreSQL (`db/schema.dbml`) sigue siendo dueño de
  identidad, RBAC, geografía, conductores/vehículos, viajes y pagos. MongoDB
  (`ViceGo`) conserva únicamente pedidos, comercios, estado operativo del
  repartidor, direcciones de entrega y metadata del contrato.
- **Respaldo previo:** `/tmp/opencode/vicego-backup-2026-11-26.json` con los 8
  documentos originales (2 por colección: `repartidores`, `usuarios`, `pedidos`,
  `comercios`). Fuera del repo; no se versionó.
- **Observación:** la URI de desarrollo tiene `readWrite` pero no `dbAdmin`:
  `collMod` está prohibido, mientras que `createCollection` con validador,
  `createIndex`, `dropIndex` y `renameCollection` sí funcionan. La migración se
  hizo reconstruyendo cada colección con sufijo `_v2`, copiando los documentos
  ya limpios y renombrando; no se usó `collMod`.
- **Cambios en la BD real:**
  - `pedidos`: eliminados `usuario_id` y `repartidor_id` (ObjectId huérfanos);
    conservados `usuario_email` y `nombre_comercio`, y añadido
    `repartidor_email` a partir del ObjectId anterior; `schemaVersion=2`.
  - `repartidores`: eliminados cédula, nombres, apellidos, teléfono, licencia,
    placa, tipo de vehículo, calificación y `activo`; quedan `email`,
    `disponible`, `estado_repartidor`, `pedido_actual_id`, `ultima_ubicacion`,
    `created_at`, `updated_at`, `schemaVersion`. Caído el índice `cedula_1`.
  - `comercios`: sin datos que quitar; `schemaVersion=2` y baja lógica por
    `activo`.
  - `usuarios`: **colección eliminada**. Sus `direcciones_embebidas` se
    preservaron en la nueva colección `direcciones_entrega`, keyed por `email`.
  - `schema_meta`: documento `_id='delivery'` con `schemaVersion=2`. No se crea
    índice `unique` sobre `_id` (MongoDB lo rechaza; el índice por defecto
    `_id_` ya garantiza unicidad).
  - Índices añadidos: `estado_pedido`, `comercio_id`, `repartidor_email`,
    compuestos `(estado_pedido, updated_at)` y `(usuario_email, created_at)`,
    `estado_repartidor`, `disponible`, `categoria`, `zona`, `activo`, y
    `email` único en `direcciones_entrega`.
- **Cambios en código y documentos:** `SCHEMA_VERSION` pasa a 2 y
  `ensureIndexes()` deja de crear el índice inválido sobre `_id` (prueba
  unitaria ajustada); `db/schema.mongodb.dbml` pasa a documentar las cinco
  colecciones reales, validadores, enums e índices; `data-model.md` y
  `README.md` reflejan el principio de propiedad y el estado real.
- **Verificación:** `ping` `ok=1`; 5 colecciones con 2/2/2/2/1 documentos y
  validador activo; consulta de campos por colección sin rastro de PII
  duplicada. Sin conexión a producción, sin escrituras en Neon y sin carga al
  DW. Queda pendiente el humo HTTP completo (falta JWKS/gRPC) y la migración
  de montos a `Decimal128`.

## 2026-11-26 — DoD: AC de MongoDB marcados como superados

- **Decisión del responsable:** dar por superados AC-003, AC-004, AC-014 y
  AC-015 tras la conexión real y la migración controlada de `ViceGo`.
- **Cambio:** `README.md` refleja los cuatro AC como `[x]` con el alcance real
  verificado (BD viva, dobles para arranque/cierre y desviaciones documentadas);
  `test/unit/dod.test.ts` exige ahora esas marcas y mantiene `[ ]` para AC-013
  (DML T-015 pausada) y AC-016 (arnés T-016 no implementado).
- **Se conservan como deuda técnica:** humo HTTP con JWKS/gRPC reales,
  `Decimal128`, convención camelCase, cobertura CRUD de pedidos/comercios y
  pruebas de integración; quedan listados en `README.md`.
- **Verificación:** 75/75 unitarias, 12/12 de contrato, `typecheck`, `lint`,
  Prettier y `git diff --check` en verde.

## 2026-11-26 — Dominio de delivery en api-delivery

- **Cambio:** nuevo `src/domain/documents.ts` (contrato v2 snake_case),
  `src/database/DeliveryRepository.ts` para `pedidos`, `comercios`,
  `repartidores` y `direcciones_entrega`, y cuatro BO bajo `src/bo/Delivery/`
  (`Pedidos`, `Comercios`, `Repartidores`, `Direcciones`). Cada escritura fija
  `schemaVersion=2` y `updated_at`; la identidad se toma del `email` del JWT
  (`claims.email` → `UserContext`), sin colección `usuarios` ni copia maestra.
- **Actions:** el registro pasa de 1 a 15 esquemas Zod estrictos en
  `src/dtos/actions.ts` (crear/obtener/listar/cambiar estado/asignar pedido,
  crear/listar/buscar comercio, estado y disponibilidad de repartidor,
  listar/agregar direcciones). `README.md` documenta destinos y el requisito de
  ampliar la DML T-015 con los 15 descriptores antes de exponerlos por HTTP.
- **Corrección:** el `email` ya viaja en el access token, así que no hace falta
  cablear `AuthClient.getUserContext` para identificar al cliente; ese método
  queda reservado para datos vigentes de `auth-service`.
- **Prueba primero:** `test/unit/delivery-domain.test.ts` y la ampliación de
  `test/unit/actions.test.ts` fallaron antes de existir el repositorio y los BO;
  después quedaron en verde. `dod.test.ts` se ajustó a las nuevas marcas de AC.
- **Verificación:** 85/85 unitarias, 12/12 de contrato, `typecheck`, `lint`,
  Prettier y `build` en verde. Consulta real **solo lectura** contra `ViceGo` con
  `createDatabase` + `DeliveryRepository`: `ping ok`, 2 comercios activos,
  repartidor `carlos.mendoza@vice.app` y 1 dirección. Sin escrituras de negocio.
- **Sigue pendiente:** validadores/índices en código o runner de migraciones,
  `Decimal128`, convención camelCase, DML T-015, arnés T-016, humo HTTP,
  gateway, auditoría/idempotencia/eventos/leases y Docker/CI.

## 2026-11-26 — T-015: DML RBAC de delivery aplicada y caché recargada

- **Decisión del responsable:** "continua con la 015" se interpretó como la
  aprobación Art. 9.5 para ampliar la DML original de Q1 (una sola action,
  `45/131` desde `44/122`) a los 15 descriptores ya implementados en
  `api-delivery`. La matriz de perfiles se fijó por analogía con las migraciones
  006–012 y quedó documentada en la cabecera del SQL y en el README.
- **Cambio:** nuevo `auth-service/db/migrations/013_delivery_actions.sql` (solo
  DML, idempotente): subsistema `Delivery`, 5 clases (`Contexto`, `Pedidos`,
  `Comercios`, `Repartidores`, `Direcciones`), 15 métodos y 57 permisos nuevos.
  Matriz: 3 actions a los 9 perfiles, 5 a `{ClienteDelivery, Superusuario}`,
  3 a `{Repartidor, Superusuario, OperadorFlota, Soporte}`, 1 a
  `{Comercio, Superusuario, Soporte}`, 2 a `{Repartidor, Superusuario}` y
  `CREAR_COMERCIO` solo a `Superusuario`.
- **Aplicación:** `pnpm run db:migrate` en `auth-service` contra **Neon de
  desarrollo** (`neondb`, cadena directa sin `-pooler`): `Aplicando
  013_delivery_actions.sql ... OK`; re-run posterior sin pendientes. Catálogo
  verificado: `44/122` → `59/179`, 15 actions `Delivery`. Sin DDL, sin
  producción y sin DW.
- **Recarga:** `cache-service` arrancado temporalmente con
  `CACHE_REFRESH_SECONDS=0` y `ReloadPermissions({})` con `x-cache-token`;
  respuesta `{ok:true, actionCount:59, permissionCount:179}`. Verificación por
  gRPC real: `reason=OK` y descriptores `Delivery/<Clase>/<metodo>` para
  `GET_DELIVERY_CONTEXT` (perfil 68), `CREAR_PEDIDO` (68),
  `MI_ESTADO_REPARTIDOR` (70) y `AGREGAR_DIRECCION` (14); `FORBIDDEN` para
  perfiles sin permiso y `UNKNOWN_ACTION` para una action inexistente. Proceso
  terminado; sin listeners residuales.
- **Pruebas:** nuevo `auth-service/test/integration/rbac-delivery.test.ts`
  verifica el SQL solo DML, las 5 clases, los 15 descriptores, la matriz de 57
  permisos, los conteos y la idempotencia. `rbac-rating.test.ts` actualizado a
  `59/179`. 12/12 de integración RBAC y 117/117 unitarias de `auth-service` en
  verde.
- **Documentación:** `api-delivery/README.md` marca AC-013 como `[x]` con la
  desviación `59/179` frente a `45/131`, documenta la recarga y deja AC-016
  como único AC pendiente; `dod.test.ts` refleja las nuevas marcas.
- **Verificación:** 85/85 unitarias y 12/12 de contrato en `api-delivery`;
  `typecheck`, `lint` y Prettier en verde en ambos servicios. Prettier sigue
  avisando de `auth-service/src/services/executeAction.ts`, archivo no tocado
  en esta tarea.
- **Sigue pendiente:** T-016, humo HTTP con JWKS/gRPC de `auth-service`,
  validadores/índices de Mongo en código, `Decimal128`, gateway y transversales.

## 2026-11-26 — T-016: integración MongoDB condicionada por `MONGODB_TEST_URI`

- **Cambio:** nuevo `api-delivery/test/integration/test-db.ts` con una guarda
  pura: sin variable, la suite se omite con aviso; exige esquema `mongodb`,
  BD con sufijo `_test`, distinta de `MONGO_URI`/`MONGO_DB_NAME` y nunca
  `admin`/`config`/`local`/`ViceGo`/`db_delivery`. Así Q3 impide apuntar a
  producción o al DW aunque se copie la cadena principal.
- **Arnés:** `test/integration/mongo.test.ts` levanta servidores gRPC reales en
  `127.0.0.1:0` con los `.proto` de `auth-service` y `cache-service`, firma un
  JWT EdDSA con claves efímeras y arranca `api-delivery` con `startServer`
  contra la BD de prueba. Cubre `schema_meta` v2, BOs con `updated_at`, baja
  lógica por email, `/healthz`, `/readyz`, `POST /execute` de extremo a extremo,
  `401` sin token y `403` para una action desconocida. La limpieza solo borra
  las fixtures con sufijo aleatorio.
- **Prueba primero:** sin `MONGODB_TEST_URI`, `pnpm run test:integration`
  terminó en verde: 6/6 de la guarda, 5 pruebas omitidas y el aviso explícito
  en stderr. Sin marca AC-016 como superada en ese escenario.
- **Ejecución real:** con `MONGODB_TEST_URI` derivada del cluster de desarrollo
  y path `/db_delivery_test`, 11/11 en verde. Verificación posterior: 5
  colecciones, 0 documentos de negocio, `schema_meta` con `schemaVersion=2` y
  `estado=ACTIVO`; el fixture se limpió. No se usó `MONGO_URI`, producción ni
  el DW.
- **Documentación:** `api-delivery/README.md` y `dod.test.ts` marcan AC-016
  como `[x]` y documentan el modo omitido y el modo real; la deuda posterior
  ya no incluye T-016.
- **Verificación:** `pnpm run typecheck`, `lint` y Prettier en verde en
  `api-delivery`; `git diff --check` sin problemas.
- **Sigue pendiente:** humo HTTP con los servicios externos en marcha,
  validadores/índices de Mongo en código, `Decimal128`, gateway y transversales.

## 2026-11-26 — Humo real: `auth-service` + `cache-service` + `api-delivery`

- **Arranque:** se levantaron los tres servicios con sus `.env` de desarrollo.
  `cache-service` cargó el RBAC real desde Neon dev al arrancar
  (`actionCount=59`, `permissionCount=179`); `auth-service` abrió `:3001` y
  gRPC `:50051` con JWKS `kid=auth-1`; `api-delivery` abrió `:3003` contra
  `MONGO_DB_NAME=ViceGo` y los gRPC por defecto `:50051`/`:50052`.
- **Token real:** `POST /login` con `admin_prueba` del seed de desarrollo
  devolvió `200` y un JWT con `iss=viceRides-auth`, `aud=viceRides`, `kid=auth-1`
  y perfiles `[11,12,13,14,68,70,71,73,74]`. La credencial no se registró.
- **Humo HTTP:** `/healthz` → `200 {"status":"ok"}`, `/readyz` → `200
  {"status":"ready"}` y `POST /execute` con `GET_DELIVERY_CONTEXT` → `200
  {"ok":true,"data":{"userId":...,"perfiles":[...],"requestId":...}}`. Sin token
  → `401 Unauthorized`; con `NO_EXISTE` → `403 Forbidden`. Solo se ejecutó una
  action de lectura, sin escribir en Mongo.
- **Gateway:** no se levantó: `pnpm dev` falló por un shim roto de `esbuild` en
  `gateway/node_modules` (fallo preexistente, ajeno a esta tarea). AC-017 sigue
  fuera de alcance.
- **Limpieza:** los tres procesos se terminaron con `SIGTERM`; `ss` confirmó
  `PUERTOS_LIBRES` en `3001`, `3003`, `3004`, `50051` y `50052`. El token se
  guardó solo en `/tmp/opencode` y se borró al terminar.
- **Documentación:** `api-delivery/README.md` pasa la sección “Humo manual” a
  “Humo real”, registra los resultados y añade el humo a la DoD; `dod.test.ts`
  refleja el nuevo encabezado y las marcas.
- **Sigue pendiente:** validadores/índices de Mongo en código, `Decimal128`,
  gateway y transversales. Sin producción ni DW.

## 2026-11-26 — Decimal128 en `api-delivery`

- **Decisión:** el dinero viaja en HTTP como cadena decimal de hasta dos
  decimales y se guarda como BSON `decimal` (`Decimal128`), nunca `number`.
  Se descartó guardar centavos enteros: pierde flexibilidad para tasas y
  exportaciones. `schemaVersion` se mantiene en `2`: es la misma forma del
  contrato v2, corregida en su representación monetaria.
- **Código:** nuevo `src/lib/decimal.ts` con `decimalString` (Zod → `Decimal128`
  canonizado a dos decimales), `aDecimal128`, normalizadores de item/montos/pago/
  menú y `serializarDecimales` recursivo. `ItemPedido`, `MontosPedido`,
  `PagoPedido` e `ItemMenu` usan `Decimal128`; los DTOs y BOs aceptan cadenas y
  `/execute` serializa la respuesta como cadena (red de seguridad en `routes.ts`).
- **Backfill:** nuevo `scripts/migrate-decimal128.mjs` (`pnpm run
  db:migrate:decimal128`), idempotente y con interruptor explícito. Dry-run
  detectó 2 pedidos y 2 comercios con importes `number`; `--apply` convirtió
  todos a `Decimal128` (`9.50`, `3.20`, `45.20`, etc.). Segunda ejecución en
  modo `backfill-only`: 0 cambios. Solo `ViceGo` de desarrollo; nunca
  producción, DW ni BD de prueba.
- **Bloqueo parcial:** el usuarioMongo de desarrollo no puede ejecutar `collMod`
  (`AtlasError 8000: user is not allowed to do action [collMod]`), así que los
  validadores `$jsonSchema` siguen con `bsonType: object` para los objetos
  monetarios. La forma destino (`bsonType: 'decimal'` en montos, items, pago y
  menú) queda versionada en el script y documentada como pendiente de un rol
  con privilegios; la validación activa de entrada la cubren Zod y los BOs.
- **Prueba primero:** nuevos `test/unit/decimal.test.ts` y aserciones en DTOs,
  BOs e integración: `instanceof Decimal128`, `toString()` exacto y ausencia de
  `$numberDecimal` en JSON. Un importe enviado como número responde `400
  VALIDATION_ERROR` por gRPC/HTTP real.
- **Verificación:** 92/92 unitarias, 12/12 de contrato y 12/12 de integración
  contra `db_delivery_test`; `typecheck` en verde. Documentación actualizada en
  `api-delivery/README.md` y `db/schema.mongodb.dbml`.
- **Sigue pendiente:** aplicar los validadores con un usuario `collMod`,
  llevar validadores/índices a código versionado, gateway y transversales.

## 2026-11-26 — Gateway reparado y delivery añadido

- **Causa del fallo previo:** `gateway/node_modules/.pnpm/node_modules` contenía
  114 archivos ejecutables `.lnk` de Windows en lugar de symlinks (p. ej.
  `which`, `semver`, `esbuild`). Eso explicaba `ERR_PNPM_CMD_SHIM_READ_MANIFEST`
  y el `SyntaxError` de `esbuild`. Se movió ese árbol a `/tmp/opencode` y se
  reinstaló con `pnpm install --offline --frozen-lockfile`; `typecheck`, `build`,
  `lint` y `format` quedaron en verde. El lockfile versionado se conservó sin
  reformatar y se añadió `.prettierignore` para excluirlo.
- **Contrato:** nuevo `api-delivery/proto/delivery.proto` (propiedad de
  `api-delivery`) con `DeliveryService.Execute` y el mismo envelope de
  `auth`/`viajes`. Copia byte-idéntica en `gateway/proto/delivery.proto` vía
  `gateway/scripts/proto-sync.sh`; la prueba de contrato verifica ambas copias.
- **api-delivery:** `GRPC_PORT=50054`, servidor gRPC propio
  (`src/grpc/{deliveryProto,struct,handlers,server}.ts`) y adaptador
  `createHttpExecute`. El RPC **no duplica** el pipeline: reutiliza
  `POST /execute` con `app.inject()`, por lo que JWT, RBAC, Zod, BO y
  `serializarDecimales` son los mismos en los dos transportes. Los errores se
  traducen a `problem+json` en `details` del error gRPC. `startServer` enlaza el
  puerto después del HTTP y lo cierra antes que Mongo.
- **Gateway:** `DELIVERY_GRPC_ADDRESS`, tercer `ExecuteClient`, destino
  `delivery` en `/execute`, upstream `delivery_upstream` y rutas Nginx
  `= /api/delivery/execute` (traductor) y `/api/delivery/` (HTTP del servicio).
  Se actualizaron `docker-compose.yml`, `.env.example`, `run-local.sh` y las
  pruebas que renderizan el template. Ya no hay `503` para delivery.
- **Prueba primero:** `api-delivery/test/unit/delivery-grpc.test.ts` (3 casos),
  aserción de `GRPC_PORT` en `env.test.ts`, contrato del proto propio y
  `gateway/test/delivery-grpc.test.mjs` (3 casos) con un servicio gRPC falso y
  sin Docker: verifica metadata, decimales como texto, `problem+json` 403 y
  destino inválido 400. 96/96 unitarias y 13/13 de contrato en `api-delivery`;
  10/10 de las pruebas del gateway ejecutables sin Docker.
- **Humo real:** `cache-service`, `auth-service`, `api-delivery` y el traductor
  del gateway arrancaron en puertos efímeros; con un JWT real firmado con las
  claves de `auth-service` y perfil `Superusuario`, `POST /execute` con
  `x-gateway-service: delivery` devolvió `200` y un cuerpo **idéntico** al HTTP
  directo, con `x-request-id=humo-delivery-gateway`. No se escribió en Mongo ni
  se tocó producción/DW. Todos los procesos se terminaron con `SIGTERM` y los
  puertos quedaron libres.
- **Bloqueo ambiental:** la suite completa del gateway sigue sin poder ejecutar
  los AC que levantan Nginx: el daemon de Docker responde `permission denied`
  en `/var/run/docker.sock` y no hay binario `nginx` local. Esos 13 casos se
  omiten ahora de forma explícita (`docker info` como guarda) para no confundir
  la ausencia del daemon con un fallo del código: `pnpm test` queda en
  `12 pass / 13 skipped / 0 fail`. Las aserciones del template y del Compose sí
  se validan sin Docker; queda ejecutar `nginx -t` donde haya Docker.
- **Sigue pendiente:** validadores `collMod` en Mongo, transversales y CI.

## 2026-11-27 — Orquestador raíz con api-delivery

- `package.json`: `dev` levanta ahora cache, auth, viajes, delivery y el
  traductor del gateway (en ese orden, con `delivery` en verde), y se añade
  `dev:delivery` junto a los scripts individuales existentes. Sin workspaces ni
  `docker:*`.
- `scripts/check-ports.mjs`: incluye `api-delivery` con los defaults de su
  `src/config/env.ts` (`:3003` HTTP y `:50054` gRPC), leídos de su `.env` o
  `.env.example` como los demás servicios.
- `gateway/test/structure.test.mjs` verifica el nuevo orden del orquestador y
  el script `dev:delivery`; `memory.md` refleja el mapa de puertos ya ocupado.
- **Reparación previa necesaria:** el `node_modules` de la raíz tenía los mismos
  symlinks convertidos en archivos `.lnk` de Windows que el del gateway
  (`ERR_PNPM_CMD_SHIM_READ_MANIFEST` en `tree-kill` y `SyntaxError` en `yargs`).
  Se movió el árbol completo a `/tmp/opencode` y se reinstaló con
  `pnpm install --offline --frozen-lockfile`; el lockfile versionado quedó intacto.
- Verificado: `node scripts/check-ports.mjs` sin puertos ocupados, la prueba de
  estructura del gateway en verde y un humo del `pnpm dev` raíz con los cinco
  servicios: cache `:3004`, auth `:3001`, viajes `:3002`, delivery `:3003`
  (gRPC `:50054`) y el traductor `:3000` respondieron `200` en sus rutas de
  salud. Todos los procesos se terminaron con `SIGTERM` y los puertos quedaron
  libres. Docker sigue sin tocarse.

## 2026-11-28 — DW real: contrato de delivery y DDL de Neon preparado

- **Decisión del responsable:** el diseño base del DW es el de los cuatro
  archivos nuevos (`db/dw_init.sql`, `db/dw_schema.dbml`, `db/dw_consultas.sql`,
  `dw_mapeo.md`); se ignora el star schema provisional de `etl-worker`.
- **Contrato de Delivery ampliado (sin subir `schemaVersion=2` ni tocar
  `.proto`):** `PedidoDoc` ya tipa `fechas_embebidas` (solicitud, asignación,
  recogida, entrega, cancelación) y `calificaciones_embebidas` (1..5). `crear()`
  congela `fecha_solicitud`; `asignarRepartidor()` escribe `fecha_asignacion` y
  **ya no pasa el pedido a `EN_CURSO`**; `cambiarEstado()` escribe recogida,
  entrega o cancelación con guarda de transición
  (`SOLICITADO→EN_CURSO→COMPLETADO`, cancelación desde `SOLICITADO`/`EN_CURSO`).
- **Nueva action `CALIFICAR_PEDIDO`:** esquema Zod estricto, BO que exige dueño
  del JWT y pedido `COMPLETADO`, y escritura atómica una sola vez. El validador
  `$jsonSchema` acepta notas `int|double|long` y hace backfill de
  `fecha_solicitud` desde `created_at` con `--apply`.
- **RBAC:** creada `auth-service/db/migrations/014_delivery_calificar.sql`
  (solo DML, idempotente) para `ClienteDelivery` y `Superusuario`: catálogo
  objetivo `60/181` y descripción corregida de `ASIGNAR_REPARTIDOR`. **No se
  aplicó en Neon ni se recargó `cache-service`**; sin ese paso la action da
  `UNKNOWN_ACTION`.
- **DDL del DW ajustado antes del primer `CREATE`:** `tipo_servicio` como
  dimensión degenerada y `UNIQUE (tipo_servicio, id_origen)`; `id_origen` del
  pedido = `_id` (hex); `activo` en `dim_ubicacion` y `dim_proveedor` (dentro de
  `hash_atributos`); `ultimo_id` en `etl_marca_agua`; `week` (ISO 8601 en
  PostgreSQL) y calendario 2020-2040. `btree_gist` está soportado en Neon
  (documentación oficial).
- **Homologación de estados:** el ETL lee los valores persistidos en Neon/Mongo
  (español), no las proyecciones HTTP en inglés de las specs ni
  `ESTADO_PAGO_DW`; `cancelado_por` se traduce en el ETL.
- Verificado sin conexión a BD: `api-delivery` 98 unitarias + 13 de contrato en
  verde, `auth-service` 117 unitarias en verde, `typecheck` y `eslint` limpios.
  `dw_init.sql` y `dw_consultas.sql` se aplicaron en un clúster PostgreSQL local
  efímero (7.672 filas de `dim_tiempo`, semanas ISO 1..53, 6 vistas creadas);
  las migraciones RBAC `001`–`014` también se aplicaron en otro clúster local y
  cerraron en `60/181`. No se ejecutó DDL/DML en Neon, no se cargó el DW, no se
  tocó `.env` ni se hizo push.

### 2026-11-28 (continuación) — migración de Atlas y decisión sobre el validador

- Se conectó al Atlas de desarrollo (`ViceGo`) solo para inspección y para
  ejecutar `scripts/migrate-decimal128.mjs`. Dry-run: 0 documentos pendientes;
  el backfill de importes y de `fechas_embebidas.fecha_solicitud` ya estaba
  aplicado (2 pedidos, importes `Decimal128`, 0 importes `double`).
- `ALLOW_DECIMAL128_MIGRATION=1 ... --apply` falló con
  `user is not allowed to do action [collMod] on [ViceGo.pedidos]`. El usuario
  de `MONGO_URI` tiene solo `readWriteAnyDatabase` (verificado con
  `connectionStatus`): puede leer/escribir/crear y borrar colecciones, pero no
  cambiar validadores. No existe ninguna API key de Atlas ni `MONGO_ADMIN_URI`
  en los `.env` del repo.
- **Decisión del responsable:** conservar el validador actual. Ya incluye los
  campos nuevos como objetos opcionales y los documentos son compatibles con el
  BO; queda pendiente únicamente el endurecimiento de `properties` definido en
  `scripts/migrate-decimal128.mjs`, que exigirá un usuario con `collMod`.
- No se modificó `.env`, no se recrearon colecciones, no se conectó a
  producción y no se cargó el DW.

## 2026-11-29 — RBAC aplicada, reload y loader real del DW (spec 041)

- **RBAC 014 aplicada en Neon de desarrollo** con
  `pnpm --dir auth-service run db:migrate`; catálogo verificado en `60/181` y
  `CALIFICAR_PEDIDO=1`. `cache-service` cargó `60/181` y
  `ReloadPermissions` devolvió
  `{"ok":true,"actionCount":60,"permissionCount":181}`; luego se detuvo.
- **Tres detalles menores de `api-delivery` corregidos:** índice único de
  `codigo_pedido` (ya existía en Atlas con el nombre `codigo_pedido_1`, no se
  creó uno nuevo), guarda de `cancelado_por` y guarda de reasignación con
  `repartidor_email` nulo/ausente. Quedaron 99 unitarias + 13 de contrato en
  verde, con `typecheck`, `eslint` y `prettier` limpios.
- **Loader real implementado en `etl-worker`:** `conexiones.py` es el único
  punto que abre sockets; `carga.py` orquesta extracción paginada con cursor
  compuesto `(updated_at, id)` y solape de 2 días; `load/dw.py` escribe
  dimensiones, hechos, `etl_lote` y `etl_marca_agua` en **una transacción**.
  Idempotencia por llaves naturales y `ON CONFLICT`; importes como `Decimal`
  hacia `numeric`, nunca `float`; proveedores SCD tipo 2 con `hash_atributos`.
- `dry-run` sigue siendo el modo por defecto. `--load` es opt-in, exige
  `OLTP_DSN`, `ATLAS_URI` y `DW_DSN` (o `DATABASE_URL` como alias) y se bloquea
  con `NODE_ENV=production`. `DW_DSN` ya no aborta el arranque. Las credenciales
  se enmascaran en `repr` de `Config`.
- Se corrigió el catálogo para el DW real: `persona` ahora trae
  `fecha_nacimiento`/`created_at`, los marcadores `$n` se traducen a `%s` para
  `psycopg`, y Atlas filtra por `updated_at` (convención real snake_case), no
  por `updatedAt`.
- Verificado: `uv run pytest -q` (incluye 6 pruebas nuevas del loader),
  `uv run ruff check .` y `uv run mypy --strict src` en verde. El DDL
  `db/dw_init.sql` se aplicó en un clúster PostgreSQL **local efímero** y dos
  cargas consecutivas dejaron `2` hechos, `1` línea, `2` lotes `OK` y `9`
  marcas: sin duplicados. No se ejecutó DML en el DW de Neon; `fact_operaciones`
  sigue en `0` allí y cualquier carga real queda supeditada a autorización
  explícita. Sin commit, sin push y sin `.env` versionado.
