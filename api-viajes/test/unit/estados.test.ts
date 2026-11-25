import { describe, expect, it } from 'vitest';
import {
  ESTADOS_VIAJE,
  ESTADO_DW,
  MOTIVO_CANCELACION_DW,
  TRANSICIONES_VIAJE,
  puedeTransitar,
} from '../../src/bo/Trips/estados.js';

describe('bo/Trips/estados — máquina de estados (013)', () => {
  it('AC-020: declara los cuatro estados operativos', () => {
    expect(ESTADOS_VIAJE).toEqual(['SOLICITADO', 'EN_CURSO', 'COMPLETADO', 'CANCELADO']);
  });

  it('AC-020: declara el flujo completo, con COMPLETADO y CANCELADO terminales', () => {
    expect(TRANSICIONES_VIAJE).toEqual({
      SOLICITADO: ['EN_CURSO', 'CANCELADO'],
      EN_CURSO: ['COMPLETADO', 'CANCELADO'],
      COMPLETADO: [],
      CANCELADO: [],
    });
  });

  it('AC-020: puedeTransitar acepta las transiciones declaradas y rechaza el resto', () => {
    expect(puedeTransitar('SOLICITADO', 'CANCELADO')).toBe(true);
    expect(puedeTransitar('SOLICITADO', 'EN_CURSO')).toBe(true);
    expect(puedeTransitar('EN_CURSO', 'COMPLETADO')).toBe(true);
    expect(puedeTransitar('EN_CURSO', 'CANCELADO')).toBe(true);
    expect(puedeTransitar('SOLICITADO', 'COMPLETADO')).toBe(false);
    expect(puedeTransitar('COMPLETADO', 'CANCELADO')).toBe(false);
    expect(puedeTransitar('CANCELADO', 'SOLICITADO')).toBe(false);
    expect(puedeTransitar('SOLICITADO', 'SOLICITADO')).toBe(false);
  });

  it('AC-020: homologa los cuatro estados al state del DW', () => {
    expect(ESTADO_DW).toEqual({
      SOLICITADO: 'REQUESTED',
      EN_CURSO: 'IN_PROGRESS',
      COMPLETADO: 'COMPLETED',
      CANCELADO: 'CANCELLED',
    });
  });

  it('AC-020: homologa los tres motivos y el sin motivo al cancel_reason del DW', () => {
    expect(MOTIVO_CANCELACION_DW).toEqual({
      PASAJERO: 'PASSENGER',
      CONDUCTOR: 'DRIVER',
      SISTEMA: 'SYSTEM',
      NONE: 'NONE',
    });
  });

  it('AC-020: las constantes son inmutables para las pruebas (sin I/O ni reloj)', () => {
    expect(Object.isFrozen(ESTADOS_VIAJE)).toBe(true);
    expect(Object.isFrozen(TRANSICIONES_VIAJE.SOLICITADO)).toBe(true);
    expect(Object.isFrozen(ESTADO_DW)).toBe(true);
    expect(Object.isFrozen(MOTIVO_CANCELACION_DW)).toBe(true);
  });
});
