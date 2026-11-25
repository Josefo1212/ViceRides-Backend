/**
 * Catálogo determinista de tarifas de viaje (spec 013,Art. 1.4).
 *
 * Módulo puro: el servidor es la única fuente de verdad y la misma entrada
 * produce siempre la misma salida. No hay tabla nueva ni variables de entorno;
 * `015` añadirá la tasa de cambio al pago, no a la tarifa del viaje.
 */

export type Moneda = 'USD' | 'VES' | 'USDT';
export type CategoriaTarifa = 'MOTO' | 'ESTANDAR' | 'EJECUTIVO';

interface TarifaCategoria {
  readonly minima: number;
  readonly porKm: number;
}

/** Tarifa base por moneda y categoría, en la moneda elegida. */
export const TARIFAS: Readonly<Record<Moneda, Readonly<Record<CategoriaTarifa, TarifaCategoria>>>> =
  Object.freeze({
    USD: Object.freeze({
      MOTO: Object.freeze({ minima: 1.5, porKm: 0.45 }),
      ESTANDAR: Object.freeze({ minima: 2, porKm: 0.65 }),
      EJECUTIVO: Object.freeze({ minima: 3, porKm: 0.95 }),
    }),
    VES: Object.freeze({
      MOTO: Object.freeze({ minima: 60, porKm: 18 }),
      ESTANDAR: Object.freeze({ minima: 80, porKm: 26 }),
      EJECUTIVO: Object.freeze({ minima: 120, porKm: 38 }),
    }),
    USDT: Object.freeze({
      MOTO: Object.freeze({ minima: 1.5, porKm: 0.45 }),
      ESTANDAR: Object.freeze({ minima: 2, porKm: 0.65 }),
      EJECUTIVO: Object.freeze({ minima: 3, porKm: 0.95 }),
    }),
  });

/** Primera banda cuyo `hasta` cubre el número de solicitudes en la zona. */
export const BANDAS_DEMANDA: readonly { readonly hasta: number; readonly multiplicador: number }[] =
  Object.freeze([
    Object.freeze({ hasta: 2, multiplicador: 1 }),
    Object.freeze({ hasta: 5, multiplicador: 1.1 }),
    Object.freeze({ hasta: 9, multiplicador: 1.25 }),
    Object.freeze({ hasta: Number.POSITIVE_INFINITY, multiplicador: 1.5 }),
  ]);

export interface CalcularTarifaInput {
  readonly categoria: CategoriaTarifa;
  readonly moneda: Moneda;
  readonly distanciaKm: number;
  readonly solicitudesEnZona: number;
}

export interface TarifaCalculada {
  readonly tarifaBase: number;
  readonly multiplicadorDemanda: number;
  readonly montoTotal: number;
}

/** Redondeo a dos decimales que evita artifacts de coma flotante. */
export const round2 = (valor: number): number => Math.round((valor + Number.EPSILON) * 100) / 100;

export const calcularTarifa = (input: CalcularTarifaInput): TarifaCalculada => {
  const { minima, porKm } = TARIFAS[input.moneda][input.categoria];
  const tarifaBase = round2(minima + porKm * input.distanciaKm);
  const banda = BANDAS_DEMANDA.find((candidata) => input.solicitudesEnZona <= candidata.hasta);
  const multiplicadorDemanda = banda?.multiplicador ?? 1.5;
  return {
    tarifaBase,
    multiplicadorDemanda,
    montoTotal: round2(tarifaBase * multiplicadorDemanda),
  };
};
