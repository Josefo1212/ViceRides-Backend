import { describe, expect, it } from 'vitest';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import { problemFromError } from '../../src/lib/problem.js';

describe('lib/problem', () => {
  it('FR-017: traduce ErrorNegocio a problem+json con code estable', () => {
    const problem = problemFromError(ErrorNegocio.notFound('no está'), 'req-1');
    expect(problem).toMatchObject({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      code: 'NOT_FOUND',
      detail: 'no está',
      instance: 'req-1',
    });
  });

  it('omite el detalle interno cuando expose es false', () => {
    const error = new ErrorNegocio('INTERNAL_ERROR', 'detalle interno', { expose: false });
    const problem = problemFromError(error);
    expect(problem.detail).toBeUndefined();
    expect(problem.instance).toBeUndefined();
  });

  it('FR-016/FR-017: mapea los códigos del servicio a su status y título', () => {
    const casos = [
      [ErrorNegocio.badRequest(), 400, 'Bad Request'],
      [ErrorNegocio.validation(), 400, 'Validation Error'],
      [ErrorNegocio.tokenInvalid(), 401, 'Unauthorized'],
      [ErrorNegocio.forbidden(), 403, 'Forbidden'],
      [ErrorNegocio.conflict(), 409, 'Conflict'],
      [ErrorNegocio.serviceUnavailable(), 503, 'Service Unavailable'],
    ] as const;
    for (const [error, status, title] of casos) {
      expect(problemFromError(error)).toMatchObject({ status, title, code: error.code });
    }
  });

  it('FR-016: token inválido usa un mensaje genérico y estable', () => {
    const error = ErrorNegocio.tokenInvalid();
    expect(error.code).toBe('AUTH_TOKEN_INVALID');
    expect(error.status).toBe(401);
    expect(error.message).toBe('Token de acceso inválido o expirado');
  });
});
