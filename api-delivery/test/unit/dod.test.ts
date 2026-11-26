import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const raiz = join(import.meta.dirname, '..', '..');
const leer = (archivo: string): string => readFileSync(join(raiz, archivo), 'utf8');

describe('T-017: cierre documental y DoD con BD en Atlas', () => {
  it('documenta arranque, variables, actions, gateway, humo y estado de la DoD', () => {
    const doc = leer('README.md');

    for (const seccion of [
      '## Arranque',
      '## Variables de entorno',
      '## Actions',
      '## Limitaciones del gateway',
      '## Humo manual',
      '## Estado de la DoD',
    ]) {
      expect(doc).toContain(seccion);
    }

    for (const texto of [
      'pnpm install',
      'pnpm run dev',
      'pnpm run typecheck',
      '127.0.0.1:3003/execute',
      'GET_DELIVERY_CONTEXT',
      'Delivery/Contexto/miContexto',
      'MONGODB_TEST_URI',
      'Constitution Check',
      'Impacto en DW',
    ]) {
      expect(doc).toContain(texto);
    }
  });

  it('marca MongoDB y la DML como superados y deja pendiente solo la integración', () => {
    const doc = leer('README.md');

    for (const ac of ['AC-003', 'AC-004', 'AC-013', 'AC-014', 'AC-015']) {
      expect(doc).toMatch(new RegExp(`- \\[x\\] ${ac}\\b`));
      expect(doc).not.toMatch(new RegExp(`- \\[ \\] ${ac}\\b`));
    }
    for (const ac of ['AC-016']) {
      expect(doc).toMatch(new RegExp(`- \\[ \\] ${ac}\\b`));
      expect(doc).not.toMatch(new RegExp(`- \\[x\\] ${ac}\\b`, 'i'));
    }

    expect(doc).toContain('T-015');
    expect(doc).toContain('T-016');
    expect(doc).toContain('013_delivery_actions.sql');
    expect(doc).toContain('59/179');
    expect(doc).toContain('ReloadPermissions');
  });

  it('versiona el README aunque el resto de Markdown sea solo local', () => {
    expect(leer('.gitignore')).toMatch(/^!README\.md$/m);
  });

  it('mantiene .env.example completo respecto a la configuración obligatoria', () => {
    const env = leer('.env.example');

    for (const variable of [
      'JWT_ISSUER',
      'JWT_AUDIENCE',
      'MONGO_URI',
      'MONGO_DB_NAME',
      'AUTH_GRPC_ADDRESS',
      'CACHE_GRPC_ADDRESS',
      'MONGODB_TEST_URI',
    ]) {
      expect(env).toContain(variable);
    }
  });
});
