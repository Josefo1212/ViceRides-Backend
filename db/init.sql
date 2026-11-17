-- =====================================================================
-- init.sql — BASELINE DE LA BD OPERATIVA (OLTP) · PostgreSQL 16 (Neon)
-- Schema: public (sin triggers, sin funciones almacenadas, sin roles)
-- Toda la logica de negocio y calculo vive en los BO del backend.
-- =====================================================================

BEGIN;

-- Guardia: no re-ejecutar sobre una base ya inicializada
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'usuario') THEN
    RAISE EXCEPTION 'init.sql ya fue aplicado: las tablas ya existen en public';
  END IF;
END $$;

-- =====================================================================
--  1. CATALOGO GEOGRAFICO Y SEGURIDAD / RBAC
-- =====================================================================

CREATE TABLE entidad_federal (
  id      int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre  varchar(60) NOT NULL UNIQUE
);

CREATE TABLE ciudad (
  id                  int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entidad_federal_id  int         NOT NULL REFERENCES entidad_federal(id),
  nombre              varchar(60) NOT NULL,
  CONSTRAINT uq_ciudad UNIQUE (entidad_federal_id, nombre)
);

CREATE TABLE persona (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cedula           varchar(20)  NOT NULL UNIQUE,
  nombres          varchar(80)  NOT NULL,
  apellidos        varchar(80)  NOT NULL,
  email            varchar(120) NOT NULL UNIQUE,   -- llave de cruce con Delivery (MongoDB) y DW
  telefono         varchar(20)  NOT NULL,
  fecha_nacimiento date,
  ciudad_id        int          NOT NULL REFERENCES ciudad(id),
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_persona_ciudad ON persona(ciudad_id);

CREATE TABLE usuario (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  persona_id         uuid         NOT NULL UNIQUE REFERENCES persona(id),
  username           varchar(60)  NOT NULL UNIQUE,
  password_hash      varchar(255) NOT NULL,          -- argon2id
  activo             boolean      NOT NULL DEFAULT true,
  debe_cambiar_clave boolean      NOT NULL DEFAULT false,
  intentos_fallidos  smallint     NOT NULL DEFAULT 0,
  bloqueado_hasta    timestamptz,
  ultimo_acceso      timestamptz,
  created_at         timestamptz  NOT NULL DEFAULT now(),
  updated_at         timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE perfil (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre_perfil  varchar(50)  NOT NULL UNIQUE,
  descripcion    varchar(200),
  activo         boolean      NOT NULL DEFAULT true
);

CREATE TABLE usuario_perfil (
  usuario_id  uuid        NOT NULL REFERENCES usuario(id),
  perfil_id   int         NOT NULL REFERENCES perfil(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (usuario_id, perfil_id)
);
CREATE INDEX ix_usuario_perfil_perfil ON usuario_perfil(perfil_id);

CREATE TABLE refresh_token (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id       uuid        NOT NULL REFERENCES usuario(id),
  familia_id       uuid        NOT NULL,
  token_hash       char(64)    NOT NULL UNIQUE,      -- SHA-256 hex
  expira_en        timestamptz NOT NULL,
  revocado_en      timestamptz,                      -- NULL = activo
  reemplazado_por  uuid        REFERENCES refresh_token(id),
  ip               varchar(45),
  user_agent       varchar(255),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_rt_usuario     ON refresh_token(usuario_id);
CREATE INDEX ix_rt_familia     ON refresh_token(familia_id);
CREATE INDEX ix_rt_expira      ON refresh_token(expira_en);
CREATE INDEX ix_rt_reemplazado ON refresh_token(reemplazado_por) WHERE reemplazado_por IS NOT NULL;

-- RBAC y Actions (llave en RAM: Subsistema_Clase_metodo_perfilId + ActionMap)
CREATE TABLE subsistema (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre       varchar(60)  NOT NULL UNIQUE,
  descripcion  varchar(200),
  activo       boolean      NOT NULL DEFAULT true
);

CREATE TABLE menu (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subsistema_id  int         NOT NULL REFERENCES subsistema(id),
  nombre         varchar(80) NOT NULL,
  icono          varchar(50),
  orden          smallint    NOT NULL DEFAULT 0,
  activo         boolean     NOT NULL DEFAULT true,
  CONSTRAINT uq_menu UNIQUE (subsistema_id, nombre)
);

CREATE TABLE opcion (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subsistema_id  int          NOT NULL REFERENCES subsistema(id),
  menu_id        int          REFERENCES menu(id),
  nombre         varchar(80)  NOT NULL,
  ruta_frontend  varchar(120) NOT NULL UNIQUE,
  descripcion    varchar(200),
  orden          smallint     NOT NULL DEFAULT 0,
  activo         boolean      NOT NULL DEFAULT true,
  CONSTRAINT uq_opcion UNIQUE (subsistema_id, nombre)
);
CREATE INDEX ix_opcion_menu ON opcion(menu_id) WHERE menu_id IS NOT NULL;

CREATE TABLE clase (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subsistema_id  int          NOT NULL REFERENCES subsistema(id),
  nombre         varchar(80)  NOT NULL,
  descripcion    varchar(200),
  activo         boolean      NOT NULL DEFAULT true,
  CONSTRAINT uq_clase UNIQUE (subsistema_id, nombre)
);

CREATE TABLE metodo (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  clase_id     int          NOT NULL REFERENCES clase(id),
  nombre       varchar(80)  NOT NULL,
  action       varchar(80)  NOT NULL UNIQUE,   -- accion publica (REQUEST_TRIP) -> (subsistema, clase, metodo)
  descripcion  varchar(200),
  activo       boolean      NOT NULL DEFAULT true,
  CONSTRAINT uq_metodo UNIQUE (clase_id, nombre)
);

CREATE TABLE permiso_opcion (
  perfil_id  int NOT NULL REFERENCES perfil(id),
  opcion_id  int NOT NULL REFERENCES opcion(id),
  PRIMARY KEY (perfil_id, opcion_id)
);
CREATE INDEX ix_permiso_opcion_opcion ON permiso_opcion(opcion_id);

CREATE TABLE permiso_metodo (
  perfil_id  int NOT NULL REFERENCES perfil(id),
  metodo_id  int NOT NULL REFERENCES metodo(id),
  PRIMARY KEY (perfil_id, metodo_id)
);
CREATE INDEX ix_permiso_metodo_metodo ON permiso_metodo(metodo_id);

-- =====================================================================
--  2. OPERACION DE VIAJES, FLOTA Y PAGOS
-- =====================================================================

CREATE TYPE tipo_vehiculo_enum   AS ENUM ('CARRO', 'MOTO', 'CAMIONETA');
CREATE TYPE categoria_viaje_enum AS ENUM ('MOTO', 'ESTANDAR', 'EJECUTIVO');
CREATE TYPE estado_viaje_enum    AS ENUM ('SOLICITADO', 'EN_CURSO', 'COMPLETADO', 'CANCELADO');
CREATE TYPE metodo_pago_enum     AS ENUM ('PAGO_MOVIL', 'ZELLE', 'EFECTIVO', 'TARJETA', 'BINANCE_PAY');
CREATE TYPE estado_pago_enum     AS ENUM ('PENDIENTE', 'APROBADO', 'RECHAZADO');
CREATE TYPE moneda_enum          AS ENUM ('USD', 'VES', 'USDT');
CREATE TYPE cancelado_por_enum   AS ENUM ('PASAJERO', 'CONDUCTOR', 'SISTEMA');

CREATE TABLE zona (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ciudad_id  int         NOT NULL REFERENCES ciudad(id),
  nombre     varchar(80) NOT NULL,
  CONSTRAINT uq_zona UNIQUE (ciudad_id, nombre)
);

-- El BO actualiza suma_calificaciones, total_calificaciones y calificacion_promedio al calificar
CREATE TABLE conductor (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  persona_id             uuid         NOT NULL UNIQUE REFERENCES persona(id),
  licencia               varchar(30)  NOT NULL UNIQUE,
  suma_calificaciones    int          NOT NULL DEFAULT 0,
  total_calificaciones   int          NOT NULL DEFAULT 0,
  calificacion_promedio  numeric(3,2) NOT NULL DEFAULT 5.00,
  disponible             boolean      NOT NULL DEFAULT true,
  activo                 boolean      NOT NULL DEFAULT true,
  created_at             timestamptz  NOT NULL DEFAULT now(),
  updated_at             timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE vehiculo (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conductor_id   uuid               NOT NULL UNIQUE REFERENCES conductor(id),
  marca          varchar(40)        NOT NULL,
  modelo         varchar(50)        NOT NULL,
  anio           smallint           NOT NULL,
  placa          varchar(15)        NOT NULL UNIQUE,
  color          varchar(30)        NOT NULL,
  tipo_vehiculo  tipo_vehiculo_enum NOT NULL,
  created_at     timestamptz        NOT NULL DEFAULT now(),
  updated_at     timestamptz        NOT NULL DEFAULT now()
);

-- El BO valida zonas, compatibilidad de vehiculo, estados y calcula monto_total
CREATE TABLE viaje (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pasajero_usuario_id    uuid                 NOT NULL REFERENCES usuario(id),
  conductor_id           uuid                 REFERENCES conductor(id),   -- NULL hasta asignar
  origen_zona_id         int                  NOT NULL REFERENCES zona(id),
  destino_zona_id        int                  NOT NULL REFERENCES zona(id),
  categoria_viaje        categoria_viaje_enum NOT NULL DEFAULT 'ESTANDAR',
  moneda                 moneda_enum          NOT NULL DEFAULT 'USD',
  distancia_km           numeric(6,2)         NOT NULL,
  tarifa_base            numeric(10,2)        NOT NULL,
  multiplicador_demanda  numeric(4,2)         NOT NULL DEFAULT 1.00,
  monto_total            numeric(10,2)        NOT NULL,
  estado                 estado_viaje_enum    NOT NULL DEFAULT 'SOLICITADO',
  cancelado_por          cancelado_por_enum,
  calificacion_viaje     smallint,
  fecha_solicitud        timestamptz          NOT NULL DEFAULT now(),
  fecha_asignacion       timestamptz,
  fecha_inicio           timestamptz,
  fecha_fin              timestamptz,
  fecha_cancelacion      timestamptz,
  updated_at             timestamptz          NOT NULL DEFAULT now()
);
CREATE INDEX ix_viaje_fecha_solicitud ON viaje(fecha_solicitud DESC);
CREATE INDEX ix_viaje_updated_at      ON viaje(updated_at);
CREATE INDEX ix_viaje_pasajero        ON viaje(pasajero_usuario_id, fecha_solicitud DESC);
CREATE INDEX ix_viaje_conductor       ON viaje(conductor_id, fecha_solicitud DESC) WHERE conductor_id IS NOT NULL;
CREATE INDEX ix_viaje_demanda_zona    ON viaje(origen_zona_id) WHERE estado = 'SOLICITADO';
CREATE UNIQUE INDEX uq_viaje_conductor_en_curso ON viaje(conductor_id) WHERE estado = 'EN_CURSO';
CREATE UNIQUE INDEX uq_viaje_pasajero_activo    ON viaje(pasajero_usuario_id) WHERE estado IN ('SOLICITADO', 'EN_CURSO');

CREATE TABLE pago_viaje (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  viaje_id      uuid               NOT NULL REFERENCES viaje(id),
  metodo_pago   metodo_pago_enum   NOT NULL,
  moneda        moneda_enum        NOT NULL DEFAULT 'USD',
  tasa_cambio   numeric(14,4),
  referencia    varchar(60),
  monto_pagado  numeric(10,2)      NOT NULL,
  estado_pago   estado_pago_enum   NOT NULL DEFAULT 'PENDIENTE',
  fecha_pago    timestamptz        NOT NULL DEFAULT now(),
  created_at    timestamptz        NOT NULL DEFAULT now(),
  updated_at    timestamptz        NOT NULL DEFAULT now()
);
CREATE INDEX ix_pago_viaje      ON pago_viaje(viaje_id);
CREATE INDEX ix_pago_updated_at ON pago_viaje(updated_at);
CREATE UNIQUE INDEX uq_pago_viaje_aprobado ON pago_viaje(viaje_id) WHERE estado_pago = 'APROBADO';
CREATE UNIQUE INDEX uq_pago_referencia ON pago_viaje(metodo_pago, referencia)
  WHERE referencia IS NOT NULL AND estado_pago <> 'RECHAZADO';

-- =====================================================================
--  3. DATOS SEMILLA MINIMOS
-- =====================================================================
INSERT INTO perfil (nombre_perfil, descripcion) VALUES
  ('Superusuario',  'Acceso total al sistema'),
  ('Pasajero',      'Solicita y califica viajes'),
  ('Conductor',     'Atiende viajes'),
  ('OperadorFlota', 'Gestiona conductores y vehiculos');

INSERT INTO subsistema (nombre, descripcion) VALUES
  ('Security', 'Usuarios, perfiles y permisos'),
  ('Trips',    'Solicitud y gestion de viajes'),
  ('Fleet',    'Conductores y vehiculos'),
  ('Billing',  'Pagos de viajes'),
  ('Delivery', 'Comercios, productos y pedidos de delivery');

COMMIT;