import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * AC-019: las copias de `api-viajes/proto/` son **idénticas byte a byte** a los
 * contratos de sus dueños (Art. 4.1). Si esta prueba falla, hay que ejecutar
 * `pnpm run proto:sync` (nunca editar la copia a mano).
 */
const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

const casos = [
  { copia: '../../proto/auth.proto', dueno: '../../../auth-service/proto/auth.proto' },
  { copia: '../../proto/cache.proto', dueno: '../../../cache-service/proto/cache.proto' },
] as const;

describe('proto:sync', () => {
  it('AC-019: cada copia coincide byte a byte con el contrato de su dueño', () => {
    for (const { copia, dueno } of casos) {
      const copiaBytes = readFileSync(here(copia));
      const duenoBytes = readFileSync(here(dueno));
      expect(copiaBytes.equals(duenoBytes), `${copia} difiere de ${dueno}`).toBe(true);
    }
  });
});
