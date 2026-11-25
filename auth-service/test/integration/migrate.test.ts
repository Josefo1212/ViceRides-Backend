import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const serviceRoot = join(import.meta.dirname, '..', '..');
const runner = join(serviceRoot, 'scripts', 'db-migrate.mjs');

/**
 * AC-005: el runner aplica las migraciones pendientes y el archivo local de
 * control evita reejecutar las ya aplicadas. Se usa un directorio temporal con
 * una migración inocua (`SELECT 1`), de modo que la BD de desarrollo no cambia.
 */
describe('runner de migraciones (integración)', () => {
  let dir: string;
  let controlFile: string;
  let env: NodeJS.ProcessEnv;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'vr-migraciones-'));
    controlFile = join(dir, '.migraciones-aplicadas');
    writeFileSync(join(dir, '001_prueba.sql'), 'SELECT 1;\n');
    env = { ...process.env, MIGRATIONS_DIR: dir, MIGRATION_CONTROL_FILE: controlFile };
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('AC-005: aplica las pendientes y registra el control local', async () => {
    const { stdout } = await run('node', [runner], { env });
    expect(stdout).toContain('Aplicando 001_prueba.sql');
    expect(stdout).toContain('OK');
    expect(readFileSync(controlFile, 'utf8')).toContain('001_prueba.sql');
  });

  it('AC-005: no reejecuta una migración ya aplicada', async () => {
    const { stdout } = await run('node', [runner], { env });
    expect(stdout).toContain('Sin migraciones pendientes');
  });
});
