import type { Db } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { ensureIndexes, SCHEMA_META_ID, SCHEMA_VERSION } from '../../src/lib/schemaVersion.js';

const fakeDb = () => {
  const createIndex = vi.fn(async (...args: unknown[]) => {
    void args;
    return 'schema_meta_id';
  });
  const updateOne = vi.fn(async (...args: unknown[]) => {
    void args;
    return { upsertedCount: 1 };
  });
  const collection = vi.fn(() => ({ createIndex, updateOne }));
  return { db: { collection } as unknown as Db, collection, createIndex, updateOne };
};

describe('schemaVersion e índices (T-005 / FR-004 / AC-003)', () => {
  it('fija la versión del esquema en código', () => {
    expect(SCHEMA_VERSION).toBe(1);
    expect(SCHEMA_META_ID).toBe('delivery');
  });

  it('declara el índice único en código antes del documento de versión', async () => {
    const { db, collection, createIndex, updateOne } = fakeDb();

    await ensureIndexes(db);

    expect(collection).toHaveBeenCalledWith('schema_meta');
    expect(createIndex).toHaveBeenCalledWith({ _id: 1 }, { unique: true, name: 'schema_meta_id' });
    expect(updateOne).toHaveBeenCalledWith(
      { _id: SCHEMA_META_ID },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          schemaVersion: SCHEMA_VERSION,
          estado: 'ACTIVO',
          createdAt: expect.any(String),
        }),
        $set: { updatedAt: expect.any(String) },
      }),
      { upsert: true },
    );
    const [, update] = updateOne.mock.calls[0] as [unknown, Record<string, Record<string, string>>];
    expect(new Date(update.$setOnInsert.createdAt).toISOString()).toBe(
      update.$setOnInsert.createdAt,
    );
    expect(new Date(update.$set.updatedAt).toISOString()).toBe(update.$set.updatedAt);
    expect(createIndex.mock.invocationCallOrder[0]).toBeLessThan(
      updateOne.mock.invocationCallOrder[0] as number,
    );
  });

  it('es idempotente: un segundo arranque no cambia el filtro por _id', async () => {
    const { db, updateOne } = fakeDb();

    await ensureIndexes(db);
    await ensureIndexes(db);

    expect(updateOne).toHaveBeenCalledTimes(2);
    expect(updateOne.mock.calls[0]?.[0]).toEqual({ _id: SCHEMA_META_ID });
    expect(updateOne.mock.calls[1]?.[0]).toEqual({ _id: SCHEMA_META_ID });
  });
});
