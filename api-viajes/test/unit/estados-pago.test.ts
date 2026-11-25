import { describe, expect, it } from 'vitest';
import * as estadosPago from '../../src/bo/Trips/estados-pago.js';
import {
  ESTADOS_PAGO,
  ESTADO_PAGO_DW,
  TRANSICIONES_PAGO,
  puedeTransitar,
} from '../../src/bo/Trips/estados-pago.js';

describe('bo/Trips/estados-pago — máquina de estados (015)', () => {
  it('AC-019: declara los tres estados operativos del enum', () => {
    expect(ESTADOS_PAGO).toEqual(['PENDIENTE', 'APROBADO', 'RECHAZADO']);
  });

  it('AC-009/AC-012: PENDIENTE transita a APROBADO o RECHAZADO; ambos son terminales', () => {
    expect(TRANSICIONES_PAGO).toEqual({
      PENDIENTE: ['APROBADO', 'RECHAZADO'],
      APROBADO: [],
      RECHAZADO: [],
    });
  });

  it('AC-013: RECHAZADO nunca vuelve a PENDIENTE en la misma fila (el reintento inserta otra)', () => {
    expect(puedeTransitar('RECHAZADO', 'PENDIENTE')).toBe(false);
    expect(puedeTransitar('APROBADO', 'PENDIENTE')).toBe(false);
  });

  it('AC-009/AC-012: puedeTransitar acepta solo las transiciones declaradas', () => {
    expect(puedeTransitar('PENDIENTE', 'APROBADO')).toBe(true);
    expect(puedeTransitar('PENDIENTE', 'RECHAZADO')).toBe(true);
    expect(puedeTransitar('PENDIENTE', 'PENDIENTE')).toBe(false);
    expect(puedeTransitar('APROBADO', 'RECHAZADO')).toBe(false);
    expect(puedeTransitar('RECHAZADO', 'APROBADO')).toBe(false);
  });

  it('AC-019: homologa los tres estados al status de fact_pago del DW', () => {
    expect(ESTADO_PAGO_DW).toEqual({
      PENDIENTE: 'PENDING',
      APROBADO: 'APPROVED',
      RECHAZADO: 'REJECTED',
    });
  });

  it('AC-019: no hay reembolsos ni estados de devolución en el módulo', () => {
    expect(Object.keys(estadosPago).sort()).toEqual(
      ['ESTADOS_PAGO', 'ESTADO_PAGO_DW', 'TRANSICIONES_PAGO', 'puedeTransitar'].sort(),
    );
    expect(JSON.stringify(TRANSICIONES_PAGO)).not.toMatch(/REEMBOLSO|REFUND/i);
    expect(Object.values(ESTADO_PAGO_DW)).not.toContain('REFUNDED');
  });

  it('AC-019: las constantes son inmutables (módulo puro, sin I/O ni reloj)', () => {
    expect(Object.isFrozen(ESTADOS_PAGO)).toBe(true);
    expect(Object.isFrozen(TRANSICIONES_PAGO)).toBe(true);
    expect(Object.isFrozen(TRANSICIONES_PAGO.PENDIENTE)).toBe(true);
    expect(Object.isFrozen(ESTADO_PAGO_DW)).toBe(true);
  });
});
