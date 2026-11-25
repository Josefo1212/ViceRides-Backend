import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Catalogo } from '../../src/bo/Security/Catalogo.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { schemaFor } from '../../src/dtos/actions.js';
import type { UserContext } from '../../src/lib/context.js';

const MIGRATION_001 = fileURLToPath(
  new URL('../../db/migrations/001_security_actions.sql', import.meta.url),
);
const MIGRATION_002 = fileURLToPath(
  new URL('../../db/migrations/002_rbac_admin.sql', import.meta.url),
);

const USER_CONTEXT: UserContext = {
  usuarioId: '00000000-0000-0000-0000-000000000000',
  email: 'catalogo@example.com',
  perfiles: [],
  requestId: 'req-catalogo',
};

/**
 * AC-001, AC-002: el BO `Security.Catalogo` lee el catálogo real de la BD de
 * desarrollo (Neon, ADR-0001, Art. 6.5).
 */
describe('Security.Catalogo (integración)', () => {
  let db: Database;
  let catalogo: Catalogo;

  beforeAll(async () => {
    db = new Database(loadConfig());
    await db.query(readFileSync(MIGRATION_001, 'utf8'));
    await db.query(readFileSync(MIGRATION_002, 'utf8'));
    catalogo = new Catalogo(db, USER_CONTEXT);
  });

  afterAll(async () => {
    await db.close();
  });

  it('AC-001: LIST_SUBSYSTEMS devuelve los subsistemas', async () => {
    const { subsystems } = await catalogo.listarSubsistemas();
    const security = subsystems.find((s) => s.name === 'Security');
    expect(security).toBeDefined();
    expect(security).toMatchObject({ id: expect.any(Number), active: true });
  });

  it('AC-001: LIST_ACTIONS devuelve las acciones con su ubicación y critical', async () => {
    const { actions } = await catalogo.listarAcciones();

    expect(actions.find((a) => a.action === 'CREATE_PROFILE')).toMatchObject({
      subsystem: 'Security',
      className: 'Perfil',
      method: 'crearPerfil',
      critical: true,
    });
    expect(actions.find((a) => a.action === 'GET_MY_PROFILE')?.critical).toBe(true);
    expect(actions.find((a) => a.action === 'ACTIVATE_MY_PROFILE')?.critical).toBe(false);
  });

  it('AC-001: LIST_ACTIONS filtra por subsistema y clase', async () => {
    const deSecurity = (await catalogo.listarAcciones({ subsystem: 'Security' })).actions;
    expect(deSecurity.length).toBeGreaterThan(0);
    expect(deSecurity.every((a) => a.subsystem === 'Security')).toBe(true);

    const deCatalogo = (
      await catalogo.listarAcciones({
        subsystem: 'Security',
        className: 'Catalogo',
      })
    ).actions;
    expect(deCatalogo.map((a) => a.action).sort()).toEqual(['LIST_ACTIONS', 'LIST_SUBSYSTEMS']);

    expect((await catalogo.listarAcciones({ subsystem: 'NoExiste' })).actions).toEqual([]);
  });

  it('AC-002: el catálogo es solo lectura (no hay REGISTER_ACTION ni SET_ACTION_ACTIVE)', async () => {
    expect(schemaFor('REGISTER_ACTION')).toBeUndefined();
    expect(schemaFor('SET_ACTION_ACTIVE')).toBeUndefined();

    const nombres = (await catalogo.listarAcciones()).actions.map((a) => a.action);
    expect(nombres).not.toContain('REGISTER_ACTION');
    expect(nombres).not.toContain('SET_ACTION_ACTIVE');
  });
});
