import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SERVICE_NAME } from '../../src/lib/service.js';

type PackageJson = {
  name: string;
  type: string;
  engines: { node: string };
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

const packageJsonPath = fileURLToPath(new URL('../../package.json', import.meta.url));

const readPackageJson = (): PackageJson =>
  JSON.parse(readFileSync(packageJsonPath, 'utf8')) as PackageJson;

describe('andamiaje de api-delivery (T-001 / AC-001)', () => {
  it('define un proyecto pnpm autónomo, ESM y con Node >=22', () => {
    const pkg = readPackageJson();
    expect(pkg.name).toBe(SERVICE_NAME);
    expect(pkg.type).toBe('module');
    expect(pkg.engines.node).toContain('22');
  });

  it('expone los scripts de calidad y ejecución esperados', () => {
    const { scripts } = readPackageJson();
    expect(scripts).toMatchObject({
      dev: expect.any(String),
      build: expect.any(String),
      start: expect.any(String),
      test: expect.any(String),
      'test:contract': expect.any(String),
      'test:integration': expect.any(String),
      lint: expect.any(String),
      format: expect.any(String),
      typecheck: expect.any(String),
      'proto:sync': expect.any(String),
    });
  });

  it('declara el stack aprobado sin workspaces ni dependencias locales', () => {
    const { dependencies, devDependencies } = readPackageJson();
    const runtime = [
      'fastify',
      'mongodb',
      '@grpc/grpc-js',
      '@grpc/proto-loader',
      'jose',
      'pino',
      'zod',
      'dotenv',
    ];
    const development = ['typescript', 'vitest', 'eslint', 'prettier', 'tsx'];

    runtime.forEach((name) => {
      expect(dependencies[name], `falta la dependencia ${name}`).toBeTypeOf('string');
    });
    development.forEach((name) => {
      expect(devDependencies[name], `falta la dependencia de desarrollo ${name}`).toBeTypeOf(
        'string',
      );
    });

    const declared = JSON.stringify({ ...dependencies, ...devDependencies });
    expect(declared).not.toContain('workspace:');
    expect(declared).not.toContain('file:');
  });
});
