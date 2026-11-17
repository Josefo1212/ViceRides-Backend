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
});
