import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { Decimal128 } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { Config } from '../../src/config/env.js';
import { createDatabase, type Database } from '../../src/database/Database.js';
import { DeliveryRepository } from '../../src/database/DeliveryRepository.js';
import { loadAuthProto } from '../../src/grpc/authProto.js';
import { createAuthClient } from '../../src/grpc/AuthClient.js';
import { createCacheClient } from '../../src/grpc/CacheClient.js';
import { loadCacheProto, Reason } from '../../src/grpc/proto.js';
import { createLogger } from '../../src/lib/logger.js';
import type { UserContext } from '../../src/lib/context.js';
import { ensureIndexes, SCHEMA_VERSION } from '../../src/lib/schemaVersion.js';
import { startServer, type RunningServer } from '../../src/index.js';
import { Comercios } from '../../src/bo/Delivery/Comercios.js';
import { Direcciones } from '../../src/bo/Delivery/Direcciones.js';
import { Pedidos } from '../../src/bo/Delivery/Pedidos.js';
import { Repartidores } from '../../src/bo/Delivery/Repartidores.js';
import { testMongoConfig } from './test-db.js';

const cfg = testMongoConfig();
if (!cfg.enabled) console.warn(cfg.reason ?? 'MONGODB_TEST_URI no definida');

const sufijo = randomUUID().slice(0, 8);
const comercioNombre = `T016-${sufijo}`;
const codigoDirecto = `T016-D-${sufijo}`;
const codigoHttp = `T016-H-${sufijo}`;
const email = `t016-${sufijo}@example.com`;

const item = {
  sku: `SKU-${sufijo}`,
  nombre: 'Pizza',
  categoria: 'Comida Rápida',
  cantidad: 2,
  precio_unitario_usd: '5.00',
  subtotal_usd: '10.00',
};
const montos = {
  subtotal_items_usd: '10.00',
  tarifa_envio_usd: '2.00',
  descuento_usd: '0.00',
  monto_total_usd: '12.00',
};
const pago = {
  metodo_pago: 'PAGO_MOVIL' as const,
  moneda: 'USD' as const,
  monto_pagado: '12.00',
  estado_pago: 'APROBADO' as const,
};

const descriptores: Record<string, { subsistema: string; clase: string; metodo: string }> = {
  CREAR_PEDIDO: { subsistema: 'Delivery', clase: 'Pedidos', metodo: 'crear' },
  OBTENER_PEDIDO: { subsistema: 'Delivery', clase: 'Pedidos', metodo: 'obtener' },
  GET_DELIVERY_CONTEXT: { subsistema: 'Delivery', clase: 'Contexto', metodo: 'miContexto' },
};

let db: Database;
let running: RunningServer;
let servidorAuth: grpc.Server;
let servidorCache: grpc.Server;
let puertoHttp: number;
let token: string;

const userContext: UserContext = {
  usuarioId: `u-${sufijo}`,
  email,
  perfiles: [68],
  requestId: `req-${sufijo}`,
};

const bind = (server: grpc.Server): Promise<number> =>
  new Promise((resolvePort, reject) => {
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (error, port) =>
      error ? reject(error) : resolvePort(port),
    );
  });

const shutdown = (server: grpc.Server): Promise<void> =>
  new Promise((resolveStop, reject) =>
    server.tryShutdown((error) => (error ? reject(error) : resolveStop())),
  );

const execute = (
  accessToken: string | undefined,
  action: string,
  params: Record<string, unknown>,
) =>
  fetch(`http://127.0.0.1:${puertoHttp}/execute`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` }),
    },
    body: JSON.stringify({ action, params }),
  });

/**
 * T-016 / AC-016: integración real solo si `MONGODB_TEST_URI` apunta a una BD
 * `*_test` distinta de la principal. Los gRPC son servidores reales en proceso
 * (mismo `.proto`), por lo que se exercita la verificación JWT y el RBAC sin
 * depender de auth-service/cache-service en marcha.
 */
describe.skipIf(!cfg.enabled)('integración MongoDB de delivery (T-016 / AC-016)', () => {
  beforeAll(async () => {
    if (!cfg.enabled) return;
    const issuer = 'viceRides-auth-it';
    const audience = 'viceRides-it';
    const kid = `it-${sufijo}`;
    const { publicKey, privateKey } = await generateKeyPair('EdDSA');
    const jwk = await exportJWK(publicKey);
    const jwksJson = JSON.stringify({
      keys: [{ ...jwk, kid, use: 'sig', alg: 'EdDSA' }],
    });
    token = await new SignJWT({ email, perfiles: [68] })
      .setProtectedHeader({ alg: 'EdDSA', kid })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(userContext.usuarioId)
      .setJti(`jti-${sufijo}`)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    servidorAuth = new grpc.Server();
    servidorAuth.addService(loadAuthProto().serviceDefinition, {
      GetJwks: (
        _call: grpc.ServerUnaryCall<object, object>,
        callback: grpc.sendUnaryData<object>,
      ) => callback(null, { jwksJson }),
      GetUserContext: (
        call: grpc.ServerUnaryCall<{ userId: string }, object>,
        callback: grpc.sendUnaryData<object>,
      ) =>
        callback(null, {
          found: true,
          userId: call.request.userId,
          email,
          active: true,
          profiles: [{ id: 68, name: 'ClienteDelivery' }],
        }),
    } as grpc.UntypedServiceImplementation);

    servidorCache = new grpc.Server();
    servidorCache.addService(loadCacheProto().serviceDefinition, {
      ResolveAndAuthorizeAction: (
        call: grpc.ServerUnaryCall<{ action: string }, object>,
        callback: grpc.sendUnaryData<object>,
      ) => {
        const descriptor = descriptores[call.request.action];
        callback(
          null,
          descriptor === undefined
            ? {
                allowed: false,
                subsistema: '',
                clase: '',
                metodo: '',
                reason: Reason.UNKNOWN_ACTION,
              }
            : { allowed: true, ...descriptor, reason: Reason.OK },
        );
      },
    } as grpc.UntypedServiceImplementation);

    const [authPort, cachePort] = await Promise.all([bind(servidorAuth), bind(servidorCache)]);
    const authAddress = `127.0.0.1:${authPort}`;
    const cacheAddress = `127.0.0.1:${cachePort}`;
    const config = {
      NODE_ENV: 'test',
      SERVICE_NAME: 'api-delivery-it',
      HOST: '127.0.0.1',
      PORT: 0,
      LOG_LEVEL: 'silent',
      AUTH_GRPC_ADDRESS: authAddress,
      AUTH_GRPC_TIMEOUT_MS: 2000,
      CACHE_GRPC_ADDRESS: cacheAddress,
      CACHE_GRPC_TIMEOUT_MS: 2000,
      JWT_ISSUER: issuer,
      JWT_AUDIENCE: audience,
    } as Config;

    db = createDatabase({
      MONGO_URI: cfg.uri ?? '',
      MONGO_DB_NAME: cfg.dbName ?? '',
      MONGODB_TIMEOUT_MS: 5000,
      MONGODB_MAX_POOL_SIZE: 10,
    });
    running = await startServer({
      config,
      db,
      logger: createLogger({ level: 'silent', serviceName: 'api-delivery-it' }),
      auth: createAuthClient({ address: authAddress, timeoutMs: 2000 }),
      cache: createCacheClient({ address: cacheAddress, timeoutMs: 2000 }),
      buildApp,
      ensureIndexes,
    });
    const address = (
      running.app as unknown as { server: { address(): { port: number } | null } }
    ).server.address();
    if (address === null) throw new Error('el servidor HTTP no quedó escuchando');
    puertoHttp = address.port;
  });

  afterAll(async () => {
    try {
      if (db !== undefined) {
        await db
          .collection('pedidos')
          .deleteMany({ codigo_pedido: { $in: [codigoDirecto, codigoHttp] } });
        await db.collection('comercios').deleteMany({ nombre: comercioNombre });
        await db.collection('repartidores').deleteOne({ email });
        await db.collection('direcciones_entrega').deleteOne({ email });
      }
    } catch {
      // Limpieza best-effort: no enmascara el resultado de las pruebas.
    }
    await running?.close();
    if (servidorAuth !== undefined) await shutdown(servidorAuth);
    if (servidorCache !== undefined) await shutdown(servidorCache);
  });

  it('AC-003: arranca contra la BD de prueba y deja schema_meta en la versión 2', async () => {
    await db.ping();
    const meta = await db.collection('schema_meta').findOne({ _id: 'delivery' });
    expect(meta).toMatchObject({
      _id: 'delivery',
      schemaVersion: SCHEMA_VERSION,
      estado: 'ACTIVO',
    });
    expect(meta?.createdAt).toBeTypeOf('string');
    expect(meta?.updatedAt).toBeTypeOf('string');
  });

  it('AC-014: los BO escriben schemaVersion, updated_at y baja lógica, sin borrado de negocio', async () => {
    const comercio = await new Comercios(db, userContext).crear({
      nombre: comercioNombre,
      categoria: 'Comida Rápida',
      entidad_federal: 'Caracas',
      ciudad: 'Caracas',
      zona: 'Centro',
    });
    expect(comercio.id).toBeTypeOf('string');

    await new Pedidos(db, userContext).crear({
      codigo_pedido: codigoDirecto,
      comercio_nombre: comercioNombre,
      items: [item],
      montos,
      pago,
    });
    const repo = new DeliveryRepository(db);
    const pedido = await repo.findPedidoByCodigo(codigoDirecto);
    expect(pedido).toMatchObject({
      codigo_pedido: codigoDirecto,
      usuario_email: email,
      estado_pedido: 'SOLICITADO',
      schemaVersion: SCHEMA_VERSION,
    });
    const guardado = pedido as {
      items_embebidos: { precio_unitario_usd: Decimal128; subtotal_usd: Decimal128 }[];
      montos_embebidos: Record<string, Decimal128>;
      pago_embebido: { monto_pagado: Decimal128 };
    };
    expect(guardado.items_embebidos[0]?.precio_unitario_usd).toBeInstanceOf(Decimal128);
    expect(guardado.items_embebidos[0]?.precio_unitario_usd.toString()).toBe('5.00');
    expect(guardado.items_embebidos[0]?.subtotal_usd.toString()).toBe('10.00');
    expect(Object.values(guardado.montos_embebidos).map((valor) => valor.toString())).toEqual([
      '10.00',
      '2.00',
      '0.00',
      '12.00',
    ]);
    expect(guardado.pago_embebido.monto_pagado).toBeInstanceOf(Decimal128);
    expect(guardado.pago_embebido.monto_pagado.toString()).toBe('12.00');
    expect(pedido?.created_at).toBeInstanceOf(Date);
    expect(pedido?.updated_at).toBeInstanceOf(Date);

    await expect(
      new Pedidos(db, { ...userContext, email: `otro-${sufijo}@example.com` }).obtener({
        codigo_pedido: codigoDirecto,
      }),
    ).rejects.toThrow('otro usuario');

    const resultado = await new Pedidos(db, userContext).cambiarEstado({
      codigo_pedido: codigoDirecto,
      estado: 'CANCELADO',
      cancelado_por: 'SISTEMA',
    });
    expect(resultado.modificado).toBe(true);
    const cancelado = await repo.findPedidoByCodigo(codigoDirecto);
    expect(cancelado).toMatchObject({ estado_pedido: 'CANCELADO', cancelado_por: 'SISTEMA' });
    expect(cancelado?._id).toBeDefined();

    await new Direcciones(db, userContext).agregar({
      etiqueta: 'Casa',
      zona: 'Centro',
      direccion: 'Av. Principal 1',
    });
    expect((await repo.listDireccionesByEmail(email))?.direcciones).toHaveLength(1);

    await new Repartidores(db, userContext).actualizarDisponibilidad({ disponible: true });
    expect((await repo.findRepartidorByEmail(email))?.estado_repartidor).toBe('DISPONIBLE');
  });

  it('AC-016: /healthz y /readyz responden tras el arranque real', async () => {
    const health = await fetch(`http://127.0.0.1:${puertoHttp}/healthz`);
    const ready = await fetch(`http://127.0.0.1:${puertoHttp}/readyz`);
    expect(health.status).toBe(200);
    expect(ready.status).toBe(200);
  });

  it('AC-016: POST /execute crea y lee un pedido con JWT y RBAC reales por gRPC', async () => {
    const crear = await execute(token, 'CREAR_PEDIDO', {
      codigo_pedido: codigoHttp,
      comercio_nombre: comercioNombre,
      items: [item],
      montos,
      pago,
    });
    expect(crear.status).toBe(200);
    const creado = (await crear.json()) as {
      ok: boolean;
      data: { codigo_pedido: string; id: string };
    };
    expect(creado).toMatchObject({ ok: true, data: { codigo_pedido: codigoHttp } });
    expect(creado.data.id).toBeTypeOf('string');

    const obtener = await execute(token, 'OBTENER_PEDIDO', { codigo_pedido: codigoHttp });
    expect(obtener.status).toBe(200);
    const detalle = (await obtener.json()) as {
      ok: boolean;
      data: {
        usuario_email: string;
        items_embebidos: { precio_unitario_usd: string }[];
        montos_embebidos: { monto_total_usd: string };
        pago_embebido: { monto_pagado: string };
      };
    };
    expect(detalle).toMatchObject({ ok: true, data: { usuario_email: email } });
    expect(detalle.data.items_embebidos[0]?.precio_unitario_usd).toBe('5.00');
    expect(detalle.data.montos_embebidos.monto_total_usd).toBe('12.00');
    expect(detalle.data.pago_embebido.monto_pagado).toBe('12.00');
    expect(JSON.stringify(detalle)).not.toContain('$numberDecimal');
  });

  it('AC-009: /execute rechaza importes enviados como número JSON', async () => {
    const respuesta = await execute(token, 'CREAR_PEDIDO', {
      codigo_pedido: `${codigoHttp}-BAD`,
      comercio_nombre: comercioNombre,
      items: [item],
      montos,
      pago: { ...pago, monto_pagado: 12 },
    });
    expect(respuesta.status).toBe(400);
    const cuerpo = (await respuesta.json()) as { code: string };
    expect(cuerpo.code).toBe('VALIDATION_ERROR');
  });

  it('AC-016: sin token responde 401 y una action desconocida responde 403', async () => {
    const sinToken = await execute(undefined, 'GET_DELIVERY_CONTEXT', {});
    expect(sinToken.status).toBe(401);
    const desconocida = await execute(token, 'NO_EXISTE', {});
    expect(desconocida.status).toBe(403);
  });
});
