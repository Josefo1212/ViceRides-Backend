import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  audit,
  auditLine,
  createAuditPort,
  setAuditPort,
  type AuditEvent,
  type AuditSink,
} from '../../src/lib/audit.js';
import type { Logger } from '../../src/lib/logger.js';

/** Logger mínimo capturable (la forma completa de pino no aporta aquí). */
const fakeLogger = (): Logger => ({ info: vi.fn(), error: vi.fn() }) as unknown as Logger;

const evento = (extra: Partial<AuditEvent> = {}): AuditEvent => ({
  event: 'AUTH_LOGIN',
  outcome: 'success',
  requestId: 'req-1',
  userId: 'u-1',
  ip: '203.0.113.7',
  ...extra,
});

/**
 * AC-012 (unidad): forma de la línea de auditoría, no-op sin puerto y
 * comportamiento best-effort del puerto y del adaptador.
 */
describe('lib/audit', () => {
  afterEach(() => setAuditPort(undefined));

  it('AC-012: auditLine añade audit:true y conserva solo los campos definidos', () => {
    const line = auditLine(evento({ action: undefined, reason: undefined }));
    expect(line).toEqual({
      audit: true,
      event: 'AUTH_LOGIN',
      outcome: 'success',
      requestId: 'req-1',
      userId: 'u-1',
      ip: '203.0.113.7',
    });
    expect(Object.keys(line)).not.toContain('action');
    expect(Object.keys(line)).not.toContain('reason');
  });

  it('AC-012: auditLine no añade claves ajenas al evento', () => {
    const line = auditLine({
      event: 'AUTH_LOGIN_FAILED',
      outcome: 'failure',
      requestId: 'req-2',
      identifierHash: 'a'.repeat(64),
    });
    expect(Object.keys(line).sort()).toEqual([
      'audit',
      'event',
      'identifierHash',
      'outcome',
      'requestId',
    ]);
  });

  it('AC-012: sin puerto es un no-op', () => {
    expect(() => audit(evento())).not.toThrow();
  });

  it('AC-012: un puerto que lanza no propaga (best-effort)', () => {
    setAuditPort({
      record: () => {
        throw new Error('sumidero roto');
      },
    });
    expect(() => audit(evento())).not.toThrow();
  });

  it('AC-012: el puerto recibe el evento', () => {
    const record = vi.fn();
    setAuditPort({ record });
    const ev = evento();
    audit(ev);
    expect(record).toHaveBeenCalledWith(ev);
  });

  it('AC-012: createAuditPort loguea y persiste por el sink', () => {
    const logger = fakeLogger();
    const registrar = vi.fn().mockResolvedValue(undefined);
    const port = createAuditPort({ logger, sink: { registrar } });

    port.record(evento());

    expect(logger.info).toHaveBeenCalledOnce();
    expect(registrar).toHaveBeenCalledWith(evento());
  });

  it('AC-012: createAuditPort traga el fallo del sink y lo registra', async () => {
    const logger = fakeLogger();
    const sink: AuditSink = {
      registrar: vi.fn().mockRejectedValue(new Error('BD caída')),
    };
    const port = createAuditPort({ logger, sink });

    expect(() => port.record(evento())).not.toThrow();
    // El fallo se registra de forma asíncrona (best-effort, FR-017).
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledOnce());
  });
});
