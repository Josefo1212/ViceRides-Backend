import { config } from 'dotenv';
import { Decimal128, MongoClient } from 'mongodb';

/**
 * Backfill de importes `number`/`double` a BSON `decimal` (Decimal128) y
 * actualización de los validadores `$jsonSchema` de `db_delivery`.
 *
 * Uso:
 *   pnpm run db:migrate:decimal128            # solo informa (dry-run)
 *   ALLOW_DECIMAL128_MIGRATION=1 pnpm run db:migrate:decimal128 -- --apply
 *   ALLOW_DECIMAL128_MIGRATION=1 pnpm run db:migrate:decimal128 -- --apply --backfill-only
 *   MONGO_ADMIN_URI=<uri-admin> ALLOW_DECIMAL128_MIGRATION=1 pnpm run db:migrate:decimal128 -- --apply
 *
 * `--backfill-only` permite avanzar cuando el usuario de desarrollo no tiene
 * permiso `collMod`. Con `MONGO_ADMIN_URI` se usa otro usuario del MISMO cluster
 * solo para `collMod`, sin mezclarlo con la `MONGO_URI` del servicio.
 *
 * Nunca se conecta a producción: exige el interruptor explícito, rechaza BDs
 * de prueba/reservadas y solo opera sobre la BD configurada en `.env` local.
 */

config({ path: '.env', quiet: true });

const uri = process.env.MONGO_URI;
const adminUri = process.env.MONGO_ADMIN_URI ?? uri;
const dbName = process.env.MONGO_DB_NAME;
const aplicar = process.argv.includes('--apply');
const soloBackfill = process.argv.includes('--backfill-only');

if (uri === undefined || uri === '' || dbName === undefined || dbName === '') {
  throw new Error('Faltan MONGO_URI o MONGO_DB_NAME en .env');
}
if (['admin', 'config', 'local', 'db_delivery_test'].includes(dbName)) {
  throw new Error(`BD reservada para la migración: ${dbName}`);
}
if (aplicar && process.env.ALLOW_DECIMAL128_MIGRATION !== '1') {
  throw new Error('Falta ALLOW_DECIMAL128_MIGRATION=1 para escribir');
}
if (adminUri !== uri) {
  const principal = new URL(uri);
  const administrador = new URL(adminUri);
  const dbAdmin = decodeURIComponent(administrador.pathname.slice(1));
  if (administrador.host !== principal.host) {
    throw new Error('MONGO_ADMIN_URI debe apuntar al mismo cluster que MONGO_URI');
  }
  if (dbAdmin !== '' && dbAdmin !== dbName) {
    throw new Error('MONGO_ADMIN_URI debe apuntar a la misma BD o no declarar path');
  }
}

const DECIMAL = { bsonType: 'decimal' };
const CAMPOS_PEDIDO = [
  'subtotal_items_usd',
  'tarifa_envio_usd',
  'descuento_usd',
  'monto_total_usd',
];
const CAMPOS_ITEM = ['precio_unitario_usd', 'subtotal_usd'];
const CAMPOS_PAGO = ['monto_pagado', 'tasa_cambio'];
const REGEX_DECIMAL = /^[0-9]+([.][0-9]{1,2})?$/;

const canonizar = (valor) => {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return null;
  return valor.toFixed(2);
};

const validadores = {
  pedidos: {
    bsonType: 'object',
    required: [
      'codigo_pedido',
      'usuario_email',
      'comercio_id',
      'estado_pedido',
      'items_embebidos',
      'montos_embebidos',
      'pago_embebido',
      'updated_at',
      'schemaVersion',
    ],
    properties: {
      codigo_pedido: { bsonType: 'string' },
      usuario_email: {
        bsonType: 'string',
        pattern: '^[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}$',
      },
      auth_usuario_id: { bsonType: ['string', 'null'] },
      comercio_id: { bsonType: 'objectId' },
      nombre_comercio: { bsonType: 'string' },
      repartidor_email: { bsonType: ['string', 'null'] },
      conductor_id: { bsonType: ['string', 'null'] },
      entidad_federal: { bsonType: 'string' },
      ciudad: { bsonType: 'string' },
      zona_origen: { bsonType: 'string' },
      zona_destino: { bsonType: 'string' },
      distancia_km: { bsonType: ['double', 'int', 'decimal'] },
      estado_pedido: { enum: ['SOLICITADO', 'EN_CURSO', 'COMPLETADO', 'CANCELADO'] },
      cancelado_por: { enum: ['PASAJERO', 'CONDUCTOR', 'COMERCIO', 'SISTEMA', null] },
      items_embebidos: {
        bsonType: 'array',
        items: {
          bsonType: 'object',
          required: [
            'sku',
            'nombre',
            'categoria',
            'cantidad',
            'precio_unitario_usd',
            'subtotal_usd',
          ],
          properties: {
            sku: { bsonType: 'string' },
            nombre: { bsonType: 'string' },
            categoria: { bsonType: 'string' },
            cantidad: { bsonType: 'int' },
            precio_unitario_usd: DECIMAL,
            subtotal_usd: DECIMAL,
          },
        },
      },
      montos_embebidos: {
        bsonType: 'object',
        required: CAMPOS_PEDIDO,
        properties: Object.fromEntries(CAMPOS_PEDIDO.map((campo) => [campo, DECIMAL])),
      },
      pago_embebido: {
        bsonType: 'object',
        required: ['metodo_pago', 'moneda', 'estado_pago', 'monto_pagado'],
        properties: {
          metodo_pago: { enum: ['PAGO_MOVIL', 'ZELLE', 'EFECTIVO', 'TARJETA', 'BINANCE_PAY'] },
          moneda: { enum: ['USD', 'VES', 'USDT'] },
          monto_pagado: DECIMAL,
          tasa_cambio: { bsonType: ['decimal', 'null'] },
          referencia: { bsonType: ['string', 'null'] },
          estado_pago: { enum: ['PENDIENTE', 'APROBADO', 'RECHAZADO'] },
        },
      },
      calificaciones_embebidas: {
        bsonType: ['object', 'null'],
        properties: {
          calificacion_pedido: {
            bsonType: ['int', 'double', 'long'],
            minimum: 1,
            maximum: 5,
          },
          calificacion_repartidor: {
            bsonType: ['int', 'double', 'long'],
            minimum: 1,
            maximum: 5,
          },
        },
      },
      fechas_embebidas: {
        bsonType: ['object', 'null'],
        properties: {
          fecha_solicitud: { bsonType: ['date', 'null'] },
          fecha_asignacion: { bsonType: ['date', 'null'] },
          fecha_recogida: { bsonType: ['date', 'null'] },
          fecha_entrega: { bsonType: ['date', 'null'] },
          fecha_cancelacion: { bsonType: ['date', 'null'] },
        },
      },
      created_at: { bsonType: 'date' },
      updated_at: { bsonType: 'date' },
      schemaVersion: { bsonType: ['int', 'long'] },
    },
  },
  comercios: {
    bsonType: 'object',
    required: [
      'nombre',
      'categoria',
      'entidad_federal',
      'ciudad',
      'zona',
      'activo',
      'updated_at',
      'schemaVersion',
    ],
    properties: {
      nombre: { bsonType: 'string' },
      categoria: { bsonType: 'string' },
      entidad_federal: { bsonType: 'string' },
      ciudad: { bsonType: 'string' },
      zona: { bsonType: 'string' },
      direccion: { bsonType: ['string', 'null'] },
      calificacion_promedio: { bsonType: ['double', 'int', 'decimal'] },
      activo: { bsonType: 'bool' },
      menu_embebido: {
        bsonType: 'array',
        items: {
          bsonType: 'object',
          required: ['sku', 'nombre', 'categoria', 'precio_usd'],
          properties: {
            sku: { bsonType: 'string' },
            nombre: { bsonType: 'string' },
            categoria: { bsonType: 'string' },
            precio_usd: DECIMAL,
            disponible: { bsonType: 'bool' },
          },
        },
      },
      created_at: { bsonType: 'date' },
      updated_at: { bsonType: 'date' },
      schemaVersion: { bsonType: ['int', 'long'] },
    },
  },
};

const cliente = new MongoClient(adminUri, { serverSelectionTimeoutMS: 5000 });
await cliente.connect();

try {
  const db = cliente.db(dbName);
  const pedidos = db.collection('pedidos');
  const comercios = db.collection('comercios');

  const CamposNumericos = (doc, campos, prefijo = '') =>
    campos.reduce((sets, campo) => {
      const valor = doc?.[campo];
      const canonico = canonizar(valor);
      if (canonico !== null && REGEX_DECIMAL.test(canonico)) {
        sets[`${prefijo}${campo}`] = Decimal128.fromString(canonico);
      }
      return sets;
    }, {});

  const pendientesPedidos = pedidos.find({
    $or: [
      ...CAMPOS_PEDIDO.map((campo) => ({ [`montos_embebidos.${campo}`]: { $type: 'number' } })),
      { 'pago_embebido.monto_pagado': { $type: 'number' } },
      { 'pago_embebido.tasa_cambio': { $type: 'number' } },
      { 'items_embebidos.precio_unitario_usd': { $type: 'number' } },
      { 'items_embebidos.subtotal_usd': { $type: 'number' } },
    ],
  });

  let pedidosActualizados = 0;
  for await (const pedido of pendientesPedidos) {
    const sets = {
      ...CamposNumericos(pedido.montos_embebidos, CAMPOS_PEDIDO, 'montos_embebidos.'),
      ...CamposNumericos(pedido.pago_embebido, CAMPOS_PAGO, 'pago_embebido.'),
    };
    (pedido.items_embebidos ?? []).forEach((item, indice) => {
      Object.assign(sets, CamposNumericos(item, CAMPOS_ITEM, `items_embebidos.${indice}.`));
    });
    if (Object.keys(sets).length === 0) continue;
    if (aplicar) await pedidos.updateOne({ _id: pedido._id }, { $set: sets });
    pedidosActualizados += 1;
  }

  const pendientesFechas = pedidos.find({
    'fechas_embebidas.fecha_solicitud': { $exists: false },
    created_at: { $type: 'date' },
  });
  let fechasActualizadas = 0;
  for await (const pedido of pendientesFechas) {
    if (aplicar) {
      await pedidos.updateOne(
        { _id: pedido._id },
        { $set: { 'fechas_embebidas.fecha_solicitud': pedido.created_at } },
      );
    }
    fechasActualizadas += 1;
  }

  const pendientesComercios = comercios.find({
    'menu_embebido.precio_usd': { $type: 'number' },
  });
  let comerciosActualizados = 0;
  for await (const comercio of pendientesComercios) {
    const sets = {};
    (comercio.menu_embebido ?? []).forEach((item, indice) => {
      Object.assign(sets, CamposNumericos(item, ['precio_usd'], `menu_embebido.${indice}.`));
    });
    if (Object.keys(sets).length === 0) continue;
    if (aplicar) await comercios.updateOne({ _id: comercio._id }, { $set: sets });
    comerciosActualizados += 1;
  }

  if (aplicar && !soloBackfill) {
    for (const [coleccion, schema] of Object.entries(validadores)) {
      await db.command({ collMod: coleccion, validator: { $jsonSchema: schema } });
    }
  }

  console.log(
    JSON.stringify({
      base: dbName,
      modo: aplicar ? (soloBackfill ? 'backfill-only' : 'apply') : 'dry-run',
      pedidosActualizados,
      fechasActualizadas,
      comerciosActualizados,
      validadores: aplicar && !soloBackfill ? Object.keys(validadores) : [],
    }),
  );
} finally {
  await cliente.close();
}
