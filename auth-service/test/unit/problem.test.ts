import { describe, expect, it } from 'vitest';
import { ErrorNegocio } from '../../src/errors/ErrorNegocio.js';
import { problemFromError } from '../../src/lib/problem.js';

describe('lib/problem', () => {
  it('AC-007: traduce ErrorNegocio a problem+json con code estable', () => {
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

  it('T-006: mapea los códigos nuevos a su status y título', () => {
    const casos = [
      [ErrorNegocio.validation(), 400, 'Validation Error'],
      [ErrorNegocio.duplicate(), 409, 'Conflict'],
      [ErrorNegocio.invalidCredentials(), 401, 'Unauthorized'],
      [ErrorNegocio.accountDisabled(), 403, 'Forbidden'],
      [ErrorNegocio.accountLocked(), 423, 'Locked'],
    ] as const;
    for (const [error, status, title] of casos) {
      expect(problemFromError(error)).toMatchObject({ status, title, code: error.code });
    }
  });

  it('AC-010: credenciales inválidas usan un mensaje genérico y estable', () => {
    const error = ErrorNegocio.invalidCredentials();
    expect(error.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(error.message).toBe('Credenciales inválidas');
  });

  it('T-004/AC-008/AC-009: mapea AUTH_REFRESH_INVALID a 401 Unauthorized', () => {
    const error = ErrorNegocio.refreshInvalid();
    expect(error.code).toBe('AUTH_REFRESH_INVALID');
    expect(error.status).toBe(401);
    expect(problemFromError(error)).toMatchObject({
      status: 401,
      title: 'Unauthorized',
      code: 'AUTH_REFRESH_INVALID',
    });
  });

  it('T-002/AC-005…AC-007: mapea AUTH_TOKEN_INVALID a 401 Unauthorized', () => {
    const error = ErrorNegocio.tokenInvalid();
    expect(error.code).toBe('AUTH_TOKEN_INVALID');
    expect(error.status).toBe(401);
    expect(problemFromError(error)).toMatchObject({
      status: 401,
      title: 'Unauthorized',
      code: 'AUTH_TOKEN_INVALID',
    });
  });

  it('T-002/AC-008: mapea forbidden a 403 Forbidden', () => {
    const error = ErrorNegocio.forbidden();
    expect(error.code).toBe('FORBIDDEN');
    expect(error.status).toBe(403);
    expect(problemFromError(error)).toMatchObject({
      status: 403,
      title: 'Forbidden',
      code: 'FORBIDDEN',
    });
  });
});
