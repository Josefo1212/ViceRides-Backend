/**
 * Máquina de estados de `pago_viaje` y homologación al DW (spec 015, Art. 8.2).
 *
 * Módulo puro: datos inmutables y una función sin I/O, reloj ni aleatoriedad.
 * `APROBADO` es terminal (no hay reembolsos en `015`) y `RECHAZADO` también:
 * un reintento con la misma `Idempotency-Key` inserta una fila nueva en
 * `PENDIENTE` en lugar de reactivar la anterior (Art. 2.4, FR-003).
 */

const estados = ['PENDIENTE', 'APROBADO', 'RECHAZADO'] as const;

/** Estados operativos (`estado_pago_enum`). */
export type EstadoPago = (typeof estados)[number];

export const ESTADOS_PAGO: readonly EstadoPago[] = Object.freeze(estados);

/** Única fuente de verdad de las transiciones permitidas sobre una misma fila. */
export const TRANSICIONES_PAGO: Readonly<Record<EstadoPago, readonly EstadoPago[]>> = Object.freeze(
  {
    PENDIENTE: Object.freeze(['APROBADO', 'RECHAZADO'] as readonly EstadoPago[]),
    APROBADO: Object.freeze([] as readonly EstadoPago[]),
    RECHAZADO: Object.freeze([] as readonly EstadoPago[]),
  },
);

export const puedeTransitar = (desde: EstadoPago, hacia: EstadoPago): boolean =>
  TRANSICIONES_PAGO[desde].includes(hacia);

/** `fact_pago.status` propuesto para `etl-worker` (Fase 5). */
export const ESTADO_PAGO_DW: Readonly<Record<EstadoPago, string>> = Object.freeze({
  PENDIENTE: 'PENDING',
  APROBADO: 'APPROVED',
  RECHAZADO: 'REJECTED',
});
