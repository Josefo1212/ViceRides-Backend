import { Decimal128 } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { aDecimal128, decimalString, serializarDecimales } from '../../src/lib/decimal.js';

describe('dinero exacto con Decimal128', () => {
  it('convierte cadenas decimales a Decimal128 canonizado con dos decimales', () => {
    for (const [entrada, esperado] of [
      ['12', '12.00'],
      ['12.3', '12.30'],
      ['0.05', '0.05'],
      ['1197.8', '1197.80'],
    ] as const) {
      const valor = aDecimal128(entrada, 'monto');
      expect(valor).toBeInstanceOf(Decimal128);
      expect(valor.toString()).toBe(esperado);
    }
  });

  it('el esquema Zod transforma la cadena y rechaza números JSON', () => {
    const valido = decimalString.safeParse('26.5');
    expect(valido.success).toBe(true);
    if (valido.success) {
      expect(valido.data).toBeInstanceOf(Decimal128);
      expect(valido.data.toString()).toBe('26.50');
    }
    for (const entrada of [26.5, -1, '12.345', 'abc', '']) {
      expect(decimalString.safeParse(entrada).success, JSON.stringify(entrada)).toBe(false);
    }
  });

  it('rechaza explícitamente un number en el normalizador de dominio', () => {
    expect(() => aDecimal128(12 as unknown as string, 'monto_pagado')).toThrow(
      'monto_pagado debe ser un importe con hasta 2 decimales',
    );
  });

  it('serializa Decimal128 anidado como cadena antes de responder HTTP', () => {
    const serializado = serializarDecimales({
      items: [{ precio: new Decimal128('9.50'), cantidad: 2 }],
      montos: { total: new Decimal128('26.50') },
      estado: 'SOLICITADO',
    });
    expect(serializado).toEqual({
      items: [{ precio: '9.50', cantidad: 2 }],
      montos: { total: '26.50' },
      estado: 'SOLICITADO',
    });
    expect(JSON.stringify(serializado)).not.toContain('$numberDecimal');
  });
});
