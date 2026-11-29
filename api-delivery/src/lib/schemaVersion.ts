import type { Db } from 'mongodb';

/** Versión del contrato de documentos de `db_delivery` (FR-004). */
export const SCHEMA_VERSION = 2;

/** Identificador fijo del documento único de metadata técnica. */
export const SCHEMA_META_ID = 'delivery';

export const SCHEMA_META_COLLECTION = 'schema_meta';

export interface SchemaMetaDocument {
  _id: string;
  schemaVersion: number;
  estado: 'ACTIVO';
  createdAt: string;
  updatedAt: string;
}

/**
 * Deja el documento de versión listo antes de que `/readyz` indique que el
 * servicio está listo (Art. 2.3). No crea índice sobre `_id`: MongoDB ya lo
 * declara único por defecto y rechaza `unique: true` en un índice `_id`.
 * Idempotente: el `upsert` usa siempre el mismo `_id`, por lo que un segundo
 * arranque no duplica nada. `schema_meta` no lleva `email` porque no
 * representa a una persona. El índice único de `codigo_pedido` usa su nombre
 * natural (`codigo_pedido_1`) para no chocar con el ya creado en Atlas.
 */
export const ensureIndexes = async (db: Db): Promise<void> => {
  await db.collection('pedidos').createIndex({ codigo_pedido: 1 }, { unique: true });

  const collection = db.collection<SchemaMetaDocument>(SCHEMA_META_COLLECTION);

  const now = new Date().toISOString();
  await collection.updateOne(
    { _id: SCHEMA_META_ID },
    {
      $setOnInsert: {
        schemaVersion: SCHEMA_VERSION,
        estado: 'ACTIVO',
        createdAt: now,
      },
      $set: { updatedAt: now },
    },
    { upsert: true },
  );
};
