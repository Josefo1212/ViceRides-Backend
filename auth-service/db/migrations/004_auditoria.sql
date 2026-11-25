-- 004_auditoria.sql — tabla de auditoría (append-only) + subsistema Auditoria
--
-- Spec 008 (hardening). DDL + DML, forward-only. Idempotente y reejecutable
-- (IF NOT EXISTS / ON CONFLICT): el runner (scripts/db-migrate.mjs) ya envuelve
-- el archivo en una transacción.
--
-- Art. 9.5: cambio de esquema APROBADO por el usuario en la compuerta de Spec
-- (2026-11-18) y confirmado en la del Plan. NO altera db/init.sql ni las
-- migraciones 001-003.
--
-- La tabla es propiedad de auth-service. Es append-only: la escribe SOLO el BO
-- `Auditoria.Evento` con una única sentencia INSERT (Art. 2.4); nunca se hace
-- UPDATE ni DELETE. Sin triggers, sin funciones almacenadas, sin `updated_at`
-- (Art. 2.1). Nunca guarda PII en claro: solo ids y, en login fallido, el
-- SHA-256 hex del identificador (`actor_hash`).
--
-- Las FK usan ON DELETE SET NULL para que el borrado de usuarios (p. ej.
-- limpieza de pruebas, ADR-0001) no falle ni destruya historia de auditoría.

CREATE TABLE IF NOT EXISTS auditoria (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evento              varchar(40) NOT NULL,
  resultado           varchar(10) NOT NULL CHECK (resultado IN ('success', 'failure')),
  usuario_id          uuid REFERENCES usuario(id) ON DELETE SET NULL,
  actor_hash          char(64),
  accion              varchar(80),
  motivo              varchar(40),
  objetivo_usuario_id uuid REFERENCES usuario(id) ON DELETE SET NULL,
  objetivo_perfil_id  int,
  ip                  varchar(45),
  request_id          varchar(64),
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_auditoria_usuario ON auditoria(usuario_id);
CREATE INDEX IF NOT EXISTS ix_auditoria_evento ON auditoria(evento);
CREATE INDEX IF NOT EXISTS ix_auditoria_created ON auditoria(created_at);

-- Subsistema Auditoria: el catálogo de la BD es espejo de `bo/` (Art. 5.2).
-- Como Session (003), no se expone por /execute: sus BO no tienen `action` que
-- autorizar, así que no se siembran clases, métodos ni acciones.
INSERT INTO subsistema (nombre, descripcion)
VALUES ('Auditoria', 'Registro de eventos de seguridad')
ON CONFLICT (nombre) DO NOTHING;
