/**
 * Política pura de bloqueo temporal por intentos fallidos (FR-010, FR-011).
 * Sin I/O: la usa el BO y se prueba de forma aislada.
 */

/** Umbral de intentos y duración del bloqueo (minutos). */
export interface LockoutPolicy {
  readonly maxIntentos: number;
  readonly minutosBloqueo: number;
}

/** Estado de intentos de un usuario, desacoplado de la fila de la BD. */
export interface EstadoIntentos {
  readonly intentosFallidos: number;
  readonly bloqueadoHasta: Date | null;
}

/** Resultado de registrar un intento fallido. */
export interface ResultadoFallo {
  readonly intentosFallidos: number;
  readonly bloqueadoHasta: Date | null;
}

/** `true` si el bloqueo sigue vigente en `ahora` (FR-011). */
export const estaBloqueado = (estado: EstadoIntentos, ahora: Date): boolean =>
  estado.bloqueadoHasta !== null && estado.bloqueadoHasta.getTime() > ahora.getTime();

/**
 * Aplica un intento fallido: incrementa el contador y, al alcanzar el umbral,
 * fija `bloqueadoHasta` y reinicia el contador (FR-010).
 */
export const siguienteFallo = (
  estado: EstadoIntentos,
  policy: LockoutPolicy,
  ahora: Date,
): ResultadoFallo => {
  const intentosFallidos = estado.intentosFallidos + 1;
  if (intentosFallidos >= policy.maxIntentos) {
    return {
      intentosFallidos: 0,
      bloqueadoHasta: new Date(ahora.getTime() + policy.minutosBloqueo * 60_000),
    };
  }
  return { intentosFallidos, bloqueadoHasta: null };
};
