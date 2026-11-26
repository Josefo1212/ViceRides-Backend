-- DDL propuesto del Data Warehouse de ViceRides — NO APLICADO (Art. 9.5).
-- Requiere aprobación explícita y un DW disponible. Solo hacia adelante.
-- Loader futuro [DW-PENDIENTE]: INSERT ... ON CONFLICT (llave natural) DO UPDATE.
-- Las fuentes operativas se leen solo con SELECT desde Neon/Atlas; aquí no hay DML.

CREATE SCHEMA IF NOT EXISTS etl;

CREATE TABLE IF NOT EXISTS etl.etl_checkpoint (
    source varchar(20) NOT NULL,
    entity varchar(60) NOT NULL,
    watermark timestamptz,
    last_id varchar(64),
    rows integer NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (source, entity)
);

-- Dimensión de geografía: la baja lógica es un atributo, nunca DELETE.
CREATE TABLE IF NOT EXISTS etl.dim_geografia (
    zona_id integer PRIMARY KEY,
    ciudad_id integer NOT NULL,
    entidad_federal_id integer NOT NULL,
    zona_nombre varchar(80) NOT NULL,
    ciudad_nombre varchar(60) NOT NULL,
    entidad_federal_nombre varchar(60) NOT NULL,
    activo boolean NOT NULL,
    updated_at timestamptz NOT NULL
);

-- llave natural: email normalizado; no se copian cédula, teléfono ni fecha de nacimiento.
CREATE TABLE IF NOT EXISTS etl.dim_persona (
    email varchar(320) PRIMARY KEY,
    persona_id uuid NOT NULL UNIQUE,
    ciudad_id integer NOT NULL,
    nombres varchar(80) NOT NULL,
    apellidos varchar(80) NOT NULL,
    updated_at timestamptz NOT NULL
);

-- ciudad_id se resuelve contra la geografía de origen; FK [DW-PENDIENTE].
CREATE TABLE IF NOT EXISTS etl.dim_conductor (
    conductor_id uuid PRIMARY KEY,
    email varchar(320) NOT NULL REFERENCES etl.dim_persona (email),
    licencia varchar(30) NOT NULL,
    disponible boolean NOT NULL,
    activo boolean NOT NULL,
    calificacion_promedio numeric(3,2) NOT NULL,
    updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS etl.dim_vehiculo (
    vehiculo_id uuid PRIMARY KEY,
    conductor_id uuid NOT NULL REFERENCES etl.dim_conductor (conductor_id),
    placa varchar(15) NOT NULL,
    marca varchar(40) NOT NULL,
    modelo varchar(50) NOT NULL,
    anio smallint NOT NULL,
    tipo_vehiculo varchar(30) NOT NULL,
    activo boolean NOT NULL,
    updated_at timestamptz NOT NULL
);

-- Solo el código homologado 1:1; nunca el valor operativo sin homologar.
CREATE TABLE IF NOT EXISTS etl.dim_estado (
    codigo varchar(30) PRIMARY KEY,
    tipo varchar(10) NOT NULL
);

CREATE TABLE IF NOT EXISTS etl.fact_viaje (
    viaje_id uuid PRIMARY KEY,
    pasajero_email varchar(320) NOT NULL REFERENCES etl.dim_persona (email),
    conductor_id uuid REFERENCES etl.dim_conductor (conductor_id),
    origen_zona_id integer NOT NULL REFERENCES etl.dim_geografia (zona_id),
    destino_zona_id integer NOT NULL REFERENCES etl.dim_geografia (zona_id),
    estado_codigo varchar(30) NOT NULL REFERENCES etl.dim_estado (codigo),
    categoria_viaje varchar(30) NOT NULL,
    moneda varchar(10) NOT NULL,
    distancia_km numeric(6,2) NOT NULL,
    tarifa_base numeric(10,2) NOT NULL,
    multiplicador_demanda numeric(4,2) NOT NULL,
    monto_total numeric(10,2) NOT NULL,
    cancelado_por varchar(20),
    calificacion_viaje smallint,
    fecha_solicitud timestamptz NOT NULL,
    fecha_asignacion timestamptz,
    fecha_inicio timestamptz,
    fecha_fin timestamptz,
    fecha_cancelacion timestamptz,
    updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS etl.fact_pago (
    pago_id uuid PRIMARY KEY,
    viaje_id uuid NOT NULL REFERENCES etl.fact_viaje (viaje_id),
    estado_codigo varchar(30) NOT NULL REFERENCES etl.dim_estado (codigo),
    metodo_pago varchar(30) NOT NULL,
    moneda varchar(10) NOT NULL,
    tasa_cambio numeric(14,4),
    referencia varchar(60),
    monto_pagado numeric(10,2) NOT NULL,
    fecha_pago timestamptz NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);
