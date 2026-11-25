# ADR-0002 — Estructura modular por subsistema (`bo/`, `security/`, `database/`, `routes/`, `lib/`)

- **Fecha:** 2026-11-16
- **Estado:** Aprobado por el responsable del proyecto
- **Ámbito:** todos los servicios TypeScript (`auth-service`, `api-viajes`, `api-delivery`)

## Contexto

El borrador inicial de la constitución (v1.1.0) describía las capas con los
nombres genéricos `transport → application → domain → infrastructure`. El
`agent.md` y la constitución vigente (v2.0.0) fijan en cambio una estructura
**concreta y común a todos los servicios**, donde la carpeta `bo/` es un espejo
del RBAC: una carpeta por `subsistema` y una clase por `clase` de negocio. Eso
es lo que hace posible el motor de reflexión (`src/security/Security.ts`): el
`BoMap` se construye escaneando `src/bo/<Subsistema>/<Clase>.ts`.

Además, el logger y el formateo de errores `problem+json` son utilidades
transversales que no encajan ni en `bo/` ni en `security/` ni en `database/`, y
duplicarlas dentro de cada capa sería peor que tener un lugar único.

## Decisión

1. La estructura de cada servicio TypeScript es la del Art. 5.2 de la
   constitución (v3.0.0): `bo/`, `config/`, `database/`, `dtos/`, `errors/`,
   `grpc/`, `lib/`, `middlewares/`, `routes/`, `security/`, `services/`, más
   `app.ts` e `index.ts`.
2. Las dependencias apuntan `routes`/`grpc`/`middlewares` → `security` → `bo` →
   `database`. Un BO nunca importa de `routes`, `middlewares` ni `grpc`.
3. Se añade `src/lib/` para utilidades transversales **sin estado de negocio**
   (por decisión del responsable: "va en `src`"): `logger.ts` y `problem.ts`.
   `lib/` puede ser importada por cualquier capa y NO DEBE importar de `bo/` ni
   de `routes/`.
4. No se crea ninguna carpeta hasta que tenga contenido real (regla de
   `agent.md` §5).

## Consecuencias

**Positivas**

- La estructura coincide con el RBAC, que es el eje del sistema: encontrar el
  código de una `action` es navegar `subsistema/clase`.
- El motor de reflexión puede escanear `src/bo/` sin ambigüedad (`loader.ts` y
  archivos auxiliares quedan excluidos por convención de nombre).
- Un solo lugar para logger y `problem+json`; los BO no saben nada de HTTP.

**Negativas / riesgos**

- Se abandona el vocabulario de capas genéricas (hexagonal/limpia); quien llegue
  del borrador v1.1.0 debe releer la estructura. Mitigación: queda fijada en la
  constitución Art. 5.2 y en `agent.md` §5.
- `lib/` es una puerta abierta a meter lógica ahí. Mitigación: la regla de que
  `lib/` no tenga estado de negocio ni importe de `bo/`.

## Referencias

- `constitucion.md` v3.0.0, Art. 5.2.
- `agent.md` §5 (estructura interna del servicio).
- `docs/adr/0001-baseline-sin-schemas-migraciones-sql-plano.md`.
