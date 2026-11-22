import { describe, expect, it } from 'vitest';
import {
  BANDAS_DEMANDA,
  TARIFAS,
  calcularTarifa,
  round2,
} from '../../src/bo/Trips/tarifa.js';

const CALCULO = {
  categoria: 'ESTANDAR' as const,
  moneda: 'USD' as const,
  distanciaKm: 8.5,
  solicitudesEnZona: 0,
};

describe('bo/Trips/tarifa — catálogo determinista (013)', () => {
  it('AC-002: calcula base + demanda y redondea el total a dos decimales', () => {
    expect(calcularTarifa(CALCULO)).toEqual({
      tarifaBase: 7.53,
      multiplicadorDemanda: 1,
      montoTotal: 7.53,
    });
    expect(
      calcularTarifa({
        ...CALCULO,
        solicitudesEnZona: 3,
      }),
    ).toEqual({ tarifaBase: 7.53, multiplicadorDemanda: 1.1, montoTotal: 8.28 });
  });

  it('NFR-006: la misma entrada produce siempre la misma salida', () => {
    const primero = calcularTarifa(CALCULO);
    const segundo = calcularTarifa(CALCULO);
    expect(segundo).toEqual(primero);
    expect(Object.isFrozen(TARIFAS.USD.ESTANDAR)).toBe(true);
    expect(Object.isFrozen(BANDAS_DEMANDA)).toBe(true);
  });

  it('AC-003: aplica los límites de las cuatro bandas de demanda', () => {
    const multiplicador = (solicitudesEnZona: number): number =>
      calcularTarifa({ ...CALCULO, solicitudesEnZona }).multiplicadorDemanda;
    expect([0, 2].map(multiplicador)).toEqual([1, 1]);
    expect([3, 5].map(multiplicador)).toEqual([1.1, 1.1]);
    expect([6, 9].map(multiplicador)).toEqual([1.25, 1.25]);
    expect([10, 50].map(multiplicador)).toEqual([1.5, 1.5]);
  });

  it('AC-002: cubre las 3×3 combinaciones de moneda y categoría', () => {
    for (const moneda of ['USD', 'VES', 'USDT'] as const) {
      for (const categoria of ['MOTO', 'ESTANDAR', 'EJECUTIVO'] as const) {
        const tarifa = calcularTarifa({ categoria, moneda, distanciaKm: 10, solicitudesEnZona: 6 });
        const { minima, porKm } = TARIFAS[moneda][categoria];
        expect(tarifa.tarifaBase).toBe(round2(minima + porKm * 10));
        expect(tarifa.multiplicadorDemanda).toBe(1.25);
        expect(tarifa.montoTotal).toBe(round2(tarifa.tarifaBase * 1.25));
      }
    }
  });

  it('AC-002: round2 evita los artefactos de coma flotante', () => {
    expect(round2(7.525)).toBe(7.53);
    expect(round2(8.283)).toBe(8.28);
    expect(round2(2)).toBe(2);
  });

  it('AC-002: la distancia escala la tarifa base sin cambiar la demanda', () => {
    const corta = calcularTarifa({ ...CALCULO, distanciaKm: 1 });
    const larga = calcularTarifa({ ...CALCULO, distanciaKm: 100 });
    expect(larga.tarifaBase).toBeGreaterThan(corta.tarifaBase);
    expect(larga.multiplicadorDemanda).toBe(corta.multiplicadorDemanda);
  });
});
