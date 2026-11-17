# Memoria del Proyecto — ViceRides Backend

Contexto persistente para sesiones de trabajo (alineado con `constitucion.md` y `agent.md`).

---

## 1. Estado actual del repositorio

- **Fase actual:** Fase 1 — `auth-service`. Specs **`001-auth-schema`** y **`002-registro-login` implementadas y verificadas**. Siguiente: **`003-jwt-refresh`** (nueva spec → compuerta de Spec).
- **Orden de implementación (`constitucion.md` Art. 9.6 y `agent.md` §7):**
  `auth-service` → `api-viajes` → `api-delivery` → `etl-worker`.
- **Artefactos vigentes:** `auth-service/specs/001-auth-schema/{spec.md,plan.md,data-model.md,tasks.md}` y `auth-service/specs/002-registro-login/{spec.md,plan.md,data-model.md,tasks.md}`.
- **002 (implementado):** `POST /register` (alta atómica persona + usuario + `usuario_perfil` con perfil `Pasajero`) y la **lógica** de login con argon2id y bloqueo por intentos (BO `Usuario`); `/login` lo expone `003`. Sin tokens, sin `actions`, sin migraciones. Contrato HTTP en inglés `camelCase`; dominio en español.
- **Constitución vigente:** `constitucion.md` **v3.0.0**.
- **Código de 001:** `auth-service/src/{config,errors,lib,database,bo/Security,security,routes,app.ts,index.ts}`, `scripts/db-migrate.mjs` y `test/{unit,integration}`. Verde: lint, typecheck, format, 9 unitarias y 5 de integración (Neon).
- **Código de 002:** `src/config/env.ts` (argon2/bloqueo), `src/services/PasswordService.ts`, `src/bo/Security/{lockout.ts,Usuario.ts,loader.ts,queries.yaml}`, `src/dtos/{registro,login}.dto.ts`, `src/errors/ErrorNegocio.ts` (+5 códigos), `src/routes/authRoutes.ts` (`POST /register`), `scripts/copy-assets.mjs`. Verde: lint, typecheck, format, **28 unitarias** y **17 de integración** (Neon); build + humo del `dist/` OK.
- **Nota de stack:** `typescript` fijado en **6.0.3** (TS 7.x no es soportado todavía por `typescript-eslint`).
- **Entorno de desarrollo:** la BD de desarrollo (Neon) tiene el esquema pero **sin datos semilla**; las pruebas de integración crean y limpian sus propios datos (incluido el perfil `Pasajero` si falta) y se ejecutan con `fileParallelism: false`.
- **Estilo de código:** toda función se declara como **flecha** (`const fn = (…) => …`); sintaxis moderna, estándar y eficiente, sin relleno. **Excepción:** métodos de clase (los BO deben vivir en el prototipo, Art. 4.5). Documentado en `agent.md` §6.

## 2. Decisiones operativas vigentes

- **Gestor de paquetes:** `pnpm` (lockfile independiente por microservicio; sin workspaces compartidos, Art. 1.5).
- **Orquestación:** `docker-compose.yml`, `gateway/` y `docs/adr/` en la raíz; baseline global en `db/init.sql` y `db/schema.dbml`. **Docker diferido** (no entra en 001).
- **Base de datos (ADR-0001):** una sola base en el schema `public`, **sin schemas `auth`/`viajes`, sin roles y sin triggers ni funciones almacenadas**. La lógica (incluido `updated_at`) vive en los BO.
- **Migraciones:** **SQL plano numerado** `SERVICIO/db/migrations/NNN_nombre.sql` (número primero), solo hacia adelante; se descarta `node-pg-migrate`. `init.sql` es el baseline (una vez sobre base vacía). El control de lo aplicado es un **archivo local** `db/migrations/.migraciones-aplicadas` (en `.gitignore`), **no una tabla en la base**.
- **Estructura de servicios (ADR-0002, Art. 5.2):** `bo/`, `config/`, `database/`, `dtos/`, `errors/`, `grpc/`, `lib/`, `middlewares/`, `routes/`, `security/`, `services/`, `app.ts`, `index.ts`; dependencias `routes`/`grpc`/`middlewares` → `security` → `bo` → `database`.
- **Pruebas:** Vitest; integración contra la **BD de desarrollo en Neon**, **sin Testcontainers** (nunca producción ni DW).
- **Specs:** cada microservicio gestiona su propia carpeta `specs/`.
- **Documentación `.md`:** en raíz `constitucion.md`, `agent.md`, `bitacora.md`, `memory.md`; por servicio `specs/NNN-slug/` y `README.md`.

## 3. Stack técnico acordado

- **Runtime / Lenguaje:** Node.js 22 LTS, TypeScript (`strict: true`), `pnpm`.
- **HTTP / WS:** Fastify 5 + `@fastify/cookie` + `@fastify/websocket`.
- **Validación:** Zod (DTO por `action`, configuración, catálogo de queries).
- **gRPC:** `@grpc/grpc-js` + `@grpc/proto-loader` (`keepCase: true`), sin generación de código.
- **PostgreSQL:** `pg`, SQL puro sin ORM, sentencias en `queries.yaml`; migraciones SQL plano.
- **MongoDB:** driver oficial `mongodb`.
- **Seguridad:** `jose` (EdDSA/RS256 + JWKS), `argon2` (argon2id), SHA-256 para refresh tokens.
- **Observabilidad y pruebas:** `pino`, Vitest (sin Testcontainers), ESLint + Prettier, `tsc --noEmit`.
- **Modelo de `actions`:** el cliente envía `{ action, params }` a `POST /<servicio>/execute`; `metodo.action` (UNIQUE) asocia la acción pública con `(subsistema, clase, metodo)`.

## 4. Convenciones críticas a recordar

- BD en español `snake_case`; código, `actions`, `params` y `.proto` en inglés `camelCase`; solo los BO traducen.
- Flujo SDD obligatorio: `constitucion → spec → plan → tasks → implementación → verificación`, con compuerta humana en cada fase.
- Nunca modificar `constitucion.md`, migraciones ya aplicadas, `.env` ni credenciales (Art. 9.5).
- Nunca ejecutar pruebas o migraciones de desarrollo contra producción ni contra el DW.
- ADR-0001 (base única en `public`, sin roles/triggers, pruebas sin Testcontainers) y ADR-0002 (estructura modular por subsistema) están **aprobados y aplicados** en `constitucion.md` **v3.0.0**.
