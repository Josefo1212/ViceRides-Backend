/**
 * Máquina de estados de `viaje` y homologación al DW (spec 013, Art. 8.2).
 *
 * Módulo puro: datos inmutables y funciones sin I/O, reloj ni aleatoriedad.
 * Declara el flujo completo para que `014` pueda activar las transiciones
 * pendientes sin rediseñar el modelo; `013` solo ejecuta
 * `SOLICITADO → CANCELADO` (por el pasajero).
 */

const estados = ['SOLICITADO', 'EN_CURSO', 'COMPLETADO', 'CANCELADO'] as const;

/** Estados operativos (`estado_viaje_enum`). */
export type EstadoViaje = (typeof estados)[number];

export const ESTADOS_VIAJE: readonly EstadoViaje[] = Object.freeze(estados);

/** Única fuente de verdad de las transiciones permitidas. */
export const TRANSICIONES_VIAJE: Readonly<Record<EstadoViaje, readonly EstadoViaje[]>> =
  Object.freeze({
    SOLICITADO: Object.freeze(['EN_CURSO', 'CANCELADO'] as readonly EstadoViaje[]),
    EN_CURSO: Object.freeze(['COMPLETADO', 'CANCELADO'] as readonly EstadoViaje[]),
    COMPLETADO: Object.freeze([] as readonly EstadoViaje[]),
    CANCELADO: Object.freeze([] as readonly EstadoViaje[]),
  });

export const puedeTransitar = (desde: EstadoViaje, hacia: EstadoViaje): boolean =>
  TRANSICIONES_VIAJE[desde].includes(hacia);

/** `fact_viaje.status` propuesto para `etl-worker` (Fase 5). */
export const ESTADO_DW: Readonly<Record<EstadoViaje, string>> = Object.freeze({
  SOLICITADO: 'REQUESTED',
  EN_CURSO: 'IN_PROGRESS',
  COMPLETADO: 'COMPLETED',
  CANCELADO: 'CANCELLED',
});

/** `fact_viaje.cancel_reason` propuesto; `NONE` representa `NULL`. */
export const MOTIVO_CANCELACION_DW: Readonly<
  Record<'PASAJERO' | 'CONDUCTOR' | 'SISTEMA' | 'NONE', string>
> = Object.freeze({
  PASAJERO: 'PASSENGER',
  CONDUCTOR: 'DRIVER',
  SISTEMA: 'SYSTEM',
  NONE: 'NONE',
});
