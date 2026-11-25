# ADR-0001 — Baseline en `public` sin roles, migraciones SQL plano y pruebas sin Testcontainers

- **Fecha:** 2026-11-16
- **Estado:** Aprobado por el responsable del proyecto · **Aplicado en `constitucion.md` v3.0.0**
- **Ámbito:** todo el backend (auth-service, api-viajes, api-delivery, etl-worker)

## Contexto

`constitucion.md` (v1.1.0) establecía, entre otras cosas:

- **Art. 1.3 / 2.1**: una base de datos por dueño, cada servicio con su propio
  schema (`auth`, `viajes`) y su propio rol de mínimos privilegios.
- **Art. 2.1 / 5.3**: las reglas de integridad y el mantenimiento de
  `updated_at` viven en la base de datos (triggers, CHECK, funciones).
- **Art. 6.2**: las pruebas de integración usan PostgreSQL real en contenedores
  locales (Testcontainers).

El `db/init.sql` vigente del proyecto, sin embargo, define **una sola base en el
schema `public`**, **sin roles**, **sin schemas por servicio**, **sin triggers**
y **sin funciones almacenadas**, y coloca toda la lógica (incluido
`updated_at` y el cálculo de `monto_total`) en los objetos de negocio del
backend. El responsable del proyecto ha confirmado que esa es la forma deseada.

## Decisión

1. **Esquema único `public`, sin roles.** `db/init.sql` se mantiene como está:
   una base compartida en `public`, sin schemas `auth`/`viajes` ni roles
   `auth_service`/`viajes_service`/`etl_reader`. El aislamiento entre servicios
   se garantiza por **disciplina de capas y revisión de código** (cada servicio
   escribe solo en las tablas de las que es dueño), no por permisos de base de
   datos.
2. **Migraciones en SQL plano numerado.** Cada servicio mantiene
   `db/migrations/NNN_nombre.sql` (número primero), aplicadas en orden y solo
   hacia adelante. `db/init.sql` es el baseline (se ejecuta una vez sobre una
   base vacía). Se descarta `node-pg-migrate`.
3. **Sin triggers ni funciones almacenadas.** Toda regla de negocio y el
   mantenimiento de `updated_at` viven en los BO/repositorios del backend.
   `updated_at = now()` se fija en cada `UPDATE` desde la aplicación.
4. **Pruebas de integración contra la BD de desarrollo existente (Neon), sin
   Testcontainers.** Nunca contra producción ni contra el Data Warehouse.

## Consecuencias

**Positivas**

- Un solo baseline y un solo endpoint de base de datos que administrar; menos
  piezas y menos permisos que sincronizar.
- La lógica de negocio queda en un único lugar (los BO), fácil de leer, probar y
  defender; no hay reglas escondidas en la base.
- No se levanta infraestructura de contenedores para las pruebas.

**Negativas / riesgos**

- **Se pierde el aislamiento duro entre servicios** (Art. 1.3). Nada en la base
  impide que `api-viajes` escriba en las tablas de `auth`; depende de disciplina
  y de revisión. Mitigación: convención documentada, revisión de PR y una única
  capa de repositorios por servicio.
- **`updated_at` puede olvidarse** en un `UPDATE` nuevo (antes lo cubría el
  trigger). Mitigación: helpers de repositorio que siempre lo fijan y una prueba
  que lo verifica (AC-009).
- **Pruebas de integración contra una base compartida** pueden dejar datos y
  chocar entre ejecuciones. Mitigación: datos desechables y/o transacción con
  `ROLLBACK`, y un branch de Neon dedicado a desarrollo/pruebas.
- Se pierde la red de seguridad de los `CHECK` que reflejaban reglas de negocio
  en la BD (ahora solo en el backend).

## Excepciones a la constitución que este ADR habilita

| Artículo | Texto vigente | Excepción aprobada |
|---|---|---|
| 1.3 | Una base de datos, un dueño (schema y rol por servicio) | Base única en `public`, sin roles; aislamiento por convención |
| 2.1 | Integridad y `updated_at` con CHECK/trigger en la BD | Sin triggers/funciones; `updated_at` y reglas en el backend |
| 6.2 | Integración con PostgreSQL real en contenedores locales | Integración contra la BD de desarrollo en Neon |
`constitucion.md` Art. X exige: (1) este ADR, (2) incremento de versión y
(3) aprobación del responsable. **Aplicado:** `constitucion.md` pasa a
**v3.0.0** (cambio de principios ⇒ versión mayor) con los Art. 1.3, 2.1 y 6.2
reescritos conforme a este ADR, y las referencias de schema normalizadas
(`metodo.action` sin prefijo `auth.`). Ver `Historial de enmiendas` al final de
`constitucion.md`.
