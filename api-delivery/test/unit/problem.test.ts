import { describe, expect, it } from 'vitest';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import { createLogger } from '../../src/lib/logger.js';
import { problemFromError } from '../../src/lib/problem.js';
import { resolveRequestId } from '../../src/lib/requestId.js';

describe('errores problem+json (T-006 / FR-011 / NFR-003)', () => {
  it.each([
    [ErrorNegocio.tokenInvalid(), 401, 'AUTH_TOKEN_INVALID'],
    [ErrorNegocio.forbidden(), 403, 'FORBIDDEN'],
    [ErrorNegocio.validation(), 400, 'VALIDATION_ERROR'],
    [ErrorNegocio.cacheUnavailable(), 503, 'CACHE_UNAVAILABLE'],
    [ErrorNegocio.serviceNotReady(), 503, 'SERVICE_NOT_READY'],
    [ErrorNegocio.internal(), 500, 'INTERNAL_ERROR'],
  ] as const)('asigna el HTTP y el code estables', (error, status, code) => {
    expect(error.status).toBe(status);
    expect(error.code).toBe(code);
    const problem = problemFromError(error, 'req-1');
    expect(problem).toMatchObject({ status, code, type: 'about:blank', instance: 'req-1' });
  });

  it('no filtra detalles internos en un error 500', () => {
    const problem = problemFromError(ErrorNegocio.internal('conexión a mongodb://secreto'));
    expect(problem.detail).toBeUndefined();
    expect(JSON.stringify(problem)).not.toContain('secreto');
  });

  it('acepta o genera un x-request-id seguro', () => {
    expect(resolveRequestId('req-abc.123')).toBe('req-abc.123');
    expect(resolveRequestId('mal\nid')).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('redacta tokens y credenciales en los logs JSON', () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'info',
      serviceName: 'api-delivery',
      destination: { write: (line: string) => lines.push(line) },
    });

    logger.info({ token: 'secreto', accessToken: 'otro-secreto' }, 'petición');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[REDACTED]');
    expect(lines[0]).not.toContain('secreto');
    expect(lines[0]).toContain('api-delivery');
  });
});
