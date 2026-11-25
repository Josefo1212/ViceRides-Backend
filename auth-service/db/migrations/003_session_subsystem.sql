-- 003_session_subsystem.sql — subsistema Session en el catálogo RBAC
--
-- SOLO DML: no crea ni altera esquema (Art. 2.1, 9.5). Idempotente y
-- reejecutable (INSERT ... ON CONFLICT). El runner (scripts/db-migrate.mjs) ya
-- envuelve el archivo en una transacción.
--
-- Contexto: el refactor de BO separó la autenticación/sesión (carpeta
-- `src/bo/Session/`) del RBAC (carpeta `src/bo/Security/`). El catálogo de la
-- BD es el espejo de `bo/` (Art. 5.2), así que se siembra el subsistema
-- `Session` para que LIST_SUBSYSTEMS lo refleje.
--
-- No se siembran clases, métodos ni acciones de Session: sus BO (`Sesion`,
-- `Usuario`) no se exponen por `/execute` (los usa directamente `authRoutes`),
-- así que no tienen `action` que autorizar. Decisión aprobada por el usuario.

INSERT INTO subsistema (nombre, descripcion)
VALUES ('Session', 'Autenticación y ciclo de vida de la sesión')
ON CONFLICT (nombre) DO NOTHING;
