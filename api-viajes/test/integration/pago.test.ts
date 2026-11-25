import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PaymentItem } from '../../src/bo/Trips/Pago.js';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Database } from '../../src/database/Database.js';
import { createAuthClient, type AuthClient } from '../../src/grpc/AuthClient.js';
import { createCacheClient, type CacheClient } from '../../src/grpc/CacheClient.js';
import { createLogger } from '../../src/lib/logger.js';
import { createJwtVerifier, type JwtVerifier } from '../../src/services/JwtVerifier.js';
import { startAuthDouble, type AuthDouble, type AuthDoubleUser } from '../support/auth.js';
import { permissionKey, startCacheDouble, type CacheDouble } from '../support/cache.js';

/**
 * Integración de `015-pagos` contra la BD de desarrollo (Neon, ADR-0001) con
 * dobles gRPC **reales** en proceso. Las fixtures escriben identidad como
 * administrador de la BD; `api-viajes` nunca escribe en `persona`/`usuario`/RBAC
 * (Art. 1.3). Los pagos **no se borran**: la limpieza es por baja lógica de los
 * viajes/zona/usuarios de la fixture (Art. 2.4, plan §7.3). Sin contenedores.
 */

const ACCIONES = [
  { action: 'CREATE_PAYMENT', metodo: 'crearPago', perfiles: ['Pasajero', 'Superusuario'] },
  { action: 'LIST_MY_PAYMENTS', metodo: 'listarMisPagos', perfiles: ['Pasajero', 'Superusuario'] },
  { action: 'GET_PAYMENT', metodo: 'obtenerPago', perfiles: ['Pasajero', 'Superusuario'] },
  {
    action: 'CONFIRM_PAYMENT',
    metodo: 'confirmarPago',
    perfiles: ['OperadorFlota', 'Soporte', 'Superusuario'],
  },
  {
    action: 'REJECT_PAYMENT',
    metodo: 'rechazarPago',
    perfiles: ['OperadorFlota', 'Soporte', 'Superusuario'],
  },
] as const;

type Moneda = 'USD' | 'VES';
type EstadoViaje = 'COMPLETADO' | 'SOLICITADO';

interface UsuarioFixture {
  readonly userId: string;
  readonly personaId: string;
  readonly email: string;
}

interface Respuesta {
  readonly status: number;
  readonly body: {
    readonly ok?: boolean;
    readonly data?: unknown;
    readonly status?: number;
    readonly code?: string;
    readonly detail?: string;
  };
  readonly raw: string;
}

describe('pagos con BD real y dobles gRPC (integración 015)', () => {
  let db: Database;
  let authDouble: AuthDouble;
  let cacheDouble: CacheDouble;
  let auth: AuthClient;
  let cache: CacheClient;
  let jwtVerifier: JwtVerifier;
  let app: ReturnType<typeof buildApp>;

  let perfilPorNombre: Map<string, number>;
  let zonaOrigen: number;
  let zonaDestino: number;
  let sufijo: string;
  let viajeUSD: string;
  let viajeVES: string;
  let viajeNoCompletado: string;
  let viajeAjeno: string;
  let pasajero: UsuarioFixture;
  let otroPasajero: UsuarioFixture;
  let operador: UsuarioFixture;
  let tokenPasajero: string;
  let tokenOtro: string;
  let tokenOperador: string;

  const zonaIds: number[] = [];
  const viajeIds: string[] = [];
  const usuarioIds: string[] = [];
  const logger = () => createLogger({ level: 'silent', serviceName: 'api-viajes-test' });

  const clave = (tag: string): string => `clave-${sufijo}-${tag}-${randomUUID().slice(0, 8)}`;
  const referencia = (tag: string): string => `REF-${sufijo}-${tag}`;

  const crearViaje = async (
    pasajeroUsuarioId: string,
    moneda: Moneda,
    estado: EstadoViaje,
    montoTotal: string,
  ): Promise<string> => {
    const resultado = await db.query<{ id: string }>(
      `INSERT INTO viaje (
         pasajero_usuario_id, origen_zona_id, destino_zona_id, categoria_viaje,
         moneda, distancia_km, tarifa_base, multiplicador_demanda, monto_total,
         estado, fecha_solicitud, fecha_inicio, fecha_fin, updated_at
       )
       VALUES (
         $1, $2, $3, 'ESTANDAR', $4::moneda_enum, 5.00, 10.00, 1.00, $5,
         $6::estado_viaje_enum, now() - interval '1 hour',
         CASE WHEN $6::estado_viaje_enum = 'COMPLETADO'
              THEN now() - interval '1 hour' END,
         CASE WHEN $6::estado_viaje_enum = 'COMPLETADO' THEN now() END,
         now()
       )
       RETURNING id`,
      [pasajeroUsuarioId, zonaOrigen, zonaDestino, moneda, montoTotal, estado],
    );
    const id = resultado.rows[0]!.id;
    viajeIds.push(id);
    return id;
  };

  const ejecutar = async (
    accessToken: string,
    action: string,
    params: Record<string, unknown> = {},
    idempotencyKey?: string,
  ): Promise<Respuesta> => {
    const headers: Record<string, string> = { authorization: `Bearer ${accessToken}` };
    if (idempotencyKey !== undefined) headers['idempotency-key'] = idempotencyKey;
    const response = await app.inject({
      method: 'POST',
      url: '/execute',
      headers,
      payload: { action, params },
    });
    return {
      status: response.statusCode,
      body: response.json() as Respuesta['body'],
      raw: response.body,
    };
  };

  const pago = (respuesta: Respuesta): PaymentItem => respuesta.body.data as PaymentItem;
  const detalle = (respuesta: Respuesta): string | undefined => respuesta.body.detail;

  const crearPago = async (
    accessToken: string,
    tripId: string,
    idempotencyKey: string,
    extras: Record<string, unknown> = {},
  ): Promise<Respuesta> =>
    await ejecutar(
      accessToken,
      'CREATE_PAYMENT',
      { tripId, method: 'ZELLE', referencia: referencia(idempotencyKey), ...extras },
      idempotencyKey,
    );

  const contar = async (sql: string, params: unknown[] = []): Promise<number> => {
    const resultado = await db.query<{ n: number }>(sql, params);
    return resultado.rows[0]!.n;
  };

  beforeAll(async () => {
    const config = loadConfig();
    db = new Database(config);
    const perfiles = await db.query<{ id: number; nombre_perfil: string }>(
      'SELECT id, nombre_perfil FROM perfil',
    );
    perfilPorNombre = new Map(perfiles.rows.map((fila) => [fila.nombre_perfil, fila.id]));

    sufijo = randomUUID().slice(0, 8);
    const entidad = await db.query<{ id: number }>(
      'INSERT INTO entidad_federal (nombre) VALUES ($1) RETURNING id',
      [`Pagos IT ${sufijo}`],
    );
    const ciudad = await db.query<{ id: number }>(
      'INSERT INTO ciudad (entidad_federal_id, nombre) VALUES ($1, $2) RETURNING id',
      [entidad.rows[0]!.id, `Ciudad Pagos IT ${sufijo}`],
    );
    for (const nombre of ['Origen', 'Destino']) {
      const zona = await db.query<{ id: number }>(
        'INSERT INTO zona (ciudad_id, nombre, activo) VALUES ($1, $2, true) RETURNING id',
        [ciudad.rows[0]!.id, `${nombre} Pagos IT ${sufijo}`],
      );
      zonaIds.push(zona.rows[0]!.id);
    }
    [zonaOrigen, zonaDestino] = zonaIds as [number, number];

    const usuarios: UsuarioFixture[] = [];
    const users = new Map<string, AuthDoubleUser>();
    for (let i = 0; i < 3; i += 1) {
      const email = `pagos-${sufijo}-${i}@example.com`;
      const persona = await db.query<{ id: string }>(
        `INSERT INTO persona (cedula, nombres, apellidos, email, telefono, ciudad_id)
         VALUES ($1, $2, 'Apellido', $3, '555', $4) RETURNING id`,
        [`PAG-${sufijo}-${i}`, `Nombre${i}`, email, ciudad.rows[0]!.id],
      );
      const personaId = persona.rows[0]!.id;
      const userId = randomUUID();
      await db.query(
        'INSERT INTO usuario (id, persona_id, username, password_hash) VALUES ($1, $2, $3, $4)',
        [userId, personaId, `pagos_${sufijo}_${i}`, 'fixture-sin-login'],
      );
      usuarios.push({ userId, personaId, email });
      usuarioIds.push(userId);
      users.set(userId, { email, personaId, active: true });
    }
    [pasajero, otroPasajero, operador] = usuarios as [
      UsuarioFixture,
      UsuarioFixture,
      UsuarioFixture,
    ];

    viajeUSD = await crearViaje(pasajero.userId, 'USD', 'COMPLETADO', '25.50');
    viajeVES = await crearViaje(pasajero.userId, 'VES', 'COMPLETADO', '100.00');
    viajeNoCompletado = await crearViaje(pasajero.userId, 'USD', 'SOLICITADO', '10.00');
    viajeAjeno = await crearViaje(otroPasajero.userId, 'USD', 'COMPLETADO', '15.00');

    const permisos = new Set<string>();
    for (const { metodo, perfiles: nombres } of ACCIONES) {
      for (const nombre of nombres) {
        permisos.add(permissionKey('Trips', 'Pago', metodo, perfilPorNombre.get(nombre)!));
      }
    }

    authDouble = await startAuthDouble({ users });
    cacheDouble = await startCacheDouble({
      actions: new Map(
        ACCIONES.map(({ action, metodo }) => [
          action,
          { subsistema: 'Trips', clase: 'Pago', metodo },
        ]),
      ),
      permissions: permisos,
    });
    auth = createAuthClient({ address: authDouble.address, timeoutMs: 2_000 });
    cache = createCacheClient({ address: cacheDouble.address, timeoutMs: 2_000 });
    jwtVerifier = createJwtVerifier({
      auth,
      alg: config.JWT_ALG,
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
    });
    await jwtVerifier.load();

    app = buildApp({ config, db, logger: logger(), cache, auth, jwtVerifier });
    app.security.refreshBo();

    const token = async (usuario: UsuarioFixture, perfil: string): Promise<string> =>
      await authDouble.signAccess({
        sub: usuario.userId,
        email: usuario.email,
        perfiles: [perfilPorNombre.get(perfil)!],
      });
    tokenPasajero = await token(pasajero, 'Pasajero');
    tokenOtro = await token(otroPasajero, 'Pasajero');
    tokenOperador = await token(operador, 'OperadorFlota');
  });

  afterAll(async () => {
    await app.close();
    cache.close();
    auth.close();
    await cacheDouble.stop();
    await authDouble.stop();

    // Baja lógica: los pagos y sus viajes se conservan para el ETL (Art. 2.4).
    await db.query(
      `UPDATE viaje
       SET estado = 'CANCELADO'::estado_viaje_enum,
           cancelado_por = 'SISTEMA'::cancelado_por_enum,
           fecha_cancelacion = now(), updated_at = now()
       WHERE id = ANY($1::uuid[])`,
      [viajeIds],
    );
    await db.query('UPDATE zona SET activo = false, updated_at = now() WHERE id = ANY($1::int[])', [
      zonaIds,
    ]);
    await db.query(
      'UPDATE usuario SET activo = false, updated_at = now() WHERE id = ANY($1::uuid[])',
      [usuarioIds],
    );
    await db.close();
  });

  it('AC-001…AC-006: alta en PENDIENTE copiando importe, moneda y referencia del viaje', async () => {
    const idempotencyKey = clave('alta');
    const creado = await crearPago(tokenPasajero, viajeUSD, idempotencyKey);

    expect(creado.status, creado.raw).toBe(200);
    expect(creado.body.ok).toBe(true);
    expect(pago(creado)).toMatchObject({
      tripId: viajeUSD,
      method: 'ZELLE',
      currency: 'USD',
      status: 'PENDING',
      reference: referencia(idempotencyKey),
      exchangeRate: null,
      reason: null,
    });
    expect(typeof pago(creado).amount).toBe('string');
    expect(Number(pago(creado).amount)).toBe(25.5);
    expect(
      await contar('SELECT count(*)::int AS n FROM pago_viaje WHERE idempotency_key = $1', [
        idempotencyKey,
      ]),
    ).toBe(1);
  });

  it('AC-004: la misma clave y payload devuelve la fila existente sin insertar', async () => {
    const idempotencyKey = clave('replay');
    const primero = await crearPago(tokenPasajero, viajeUSD, idempotencyKey);
    const segundo = await crearPago(tokenPasajero, viajeUSD, idempotencyKey);

    expect(primero.status).toBe(200);
    expect(segundo.status).toBe(200);
    expect(pago(segundo).id).toBe(pago(primero).id);
    expect(
      await contar('SELECT count(*)::int AS n FROM pago_viaje WHERE idempotency_key = $1', [
        idempotencyKey,
      ]),
    ).toBe(1);
  });

  it('AC-005: la misma clave con otro payload responde 409 PAYMENT_IDEMPOTENCY_CONFLICT', async () => {
    const idempotencyKey = clave('conflicto');
    await crearPago(tokenPasajero, viajeUSD, idempotencyKey);
    const distinto = await ejecutar(
      tokenPasajero,
      'CREATE_PAYMENT',
      {
        tripId: viajeUSD,
        method: 'ZELLE',
        referencia: referencia(`${idempotencyKey}-otra`),
      },
      idempotencyKey,
    );

    expect(distinto.status).toBe(409);
    expect(distinto.body.code).toBe('CONFLICT');
    expect(detalle(distinto)).toBe('PAYMENT_IDEMPOTENCY_CONFLICT');
  });

  it('AC-008: una referencia duplicada con otra clave responde 409 PAYMENT_REFERENCE_CONFLICT', async () => {
    const referenciaComun = referencia('duplicada');
    const primero = await ejecutar(
      tokenPasajero,
      'CREATE_PAYMENT',
      { tripId: viajeUSD, method: 'ZELLE', referencia: referenciaComun },
      clave('ref-1'),
    );
    const segundo = await ejecutar(
      tokenPasajero,
      'CREATE_PAYMENT',
      { tripId: viajeUSD, method: 'ZELLE', referencia: referenciaComun },
      clave('ref-2'),
    );

    expect(primero.status).toBe(200);
    expect(segundo.status).toBe(409);
    expect(detalle(segundo)).toBe('PAYMENT_REFERENCE_CONFLICT');
  });

  it('AC-004: Idempotency-Key ausente o inválida responde 400 con su token en detail', async () => {
    const sinClave = await ejecutar(tokenPasajero, 'CREATE_PAYMENT', {
      tripId: viajeUSD,
      method: 'EFECTIVO',
    });
    const invalida = await ejecutar(
      tokenPasajero,
      'CREATE_PAYMENT',
      { tripId: viajeUSD, method: 'EFECTIVO' },
      'corta',
    );

    expect(sinClave.status).toBe(400);
    expect(sinClave.body.code).toBe('BAD_REQUEST');
    expect(detalle(sinClave)).toBe('PAYMENT_IDEMPOTENCY_REQUIRED');
    expect(invalida.status).toBe(400);
    expect(detalle(invalida)).toBe('PAYMENT_IDEMPOTENCY_INVALID');
  });

  it('AC-004: la cabecera se valida también en actions que no la exigen', async () => {
    const invalida = await ejecutar(tokenPasajero, 'LIST_MY_PAYMENTS', {}, 'corta');
    const valida = await ejecutar(tokenPasajero, 'LIST_MY_PAYMENTS', {}, clave('listado'));

    expect(invalida.status).toBe(400);
    expect(detalle(invalida)).toBe('PAYMENT_IDEMPOTENCY_INVALID');
    expect(valida.status).toBe(200);
  });

  it('AC-002: EFECTIVO admite referencia nula', async () => {
    const creado = await ejecutar(
      tokenPasajero,
      'CREATE_PAYMENT',
      { tripId: viajeUSD, method: 'EFECTIVO' },
      clave('efectivo'),
    );

    expect(creado.status, creado.raw).toBe(200);
    expect(pago(creado).reference).toBeNull();
  });

  it('AC-007: VES exige tasaCambio y la conserva como cadena decimal', async () => {
    const sinTasa = await ejecutar(
      tokenPasajero,
      'CREATE_PAYMENT',
      { tripId: viajeVES, method: 'ZELLE', referencia: referencia('ves-sin-tasa') },
      clave('ves-sin-tasa'),
    );
    const creado = await crearPago(tokenPasajero, viajeVES, clave('ves'), {
      tasaCambio: '36.5000',
    });

    expect(sinTasa.status).toBe(400);
    expect(sinTasa.body.code).toBe('VALIDATION_ERROR');
    expect(creado.status, creado.raw).toBe(200);
    expect(pago(creado).currency).toBe('VES');
    expect(typeof pago(creado).exchangeRate).toBe('string');
    expect(Number(pago(creado).exchangeRate)).toBe(36.5);
  });

  it('AC-003: viaje ajeno responde 404 y viaje no COMPLETADO responde 409', async () => {
    const ajeno = await crearPago(tokenPasajero, viajeAjeno, clave('ajeno'));
    const noCompletado = await crearPago(tokenPasajero, viajeNoCompletado, clave('estado'));

    expect(ajeno.status).toBe(404);
    expect(ajeno.body.code).toBe('NOT_FOUND');
    expect(noCompletado.status).toBe(409);
    expect(detalle(noCompletado)).toBe('INVALID_TRIP_STATE');
  });

  it('AC-003: una moneda distinta a la del viaje responde 409 INVALID_TRIP_STATE', async () => {
    const distinta = await crearPago(tokenPasajero, viajeUSD, clave('moneda'), {
      currency: 'VES',
      tasaCambio: '36.5000',
    });

    expect(distinta.status).toBe(409);
    expect(detalle(distinta)).toBe('INVALID_TRIP_STATE');
  });

  it('AC-014/AC-015: listado paginado y detalle filtran por el sub del JWT', async () => {
    const otroPago = await crearPago(tokenOtro, viajeAjeno, clave('otro'));
    expect(otroPago.status, otroPago.raw).toBe(200);

    const propios = await ejecutar(tokenPasajero, 'LIST_MY_PAYMENTS', {});
    const segundaPagina = await ejecutar(tokenPasajero, 'LIST_MY_PAYMENTS', {
      page: 2,
      pageSize: 1,
    });
    const ajeno = await ejecutar(tokenPasajero, 'GET_PAYMENT', { paymentId: pago(otroPago).id });

    expect(propios.status, propios.raw).toBe(200);
    const pagina = propios.body.data as {
      items: PaymentItem[];
      page: number;
      pageSize: number;
      total: number;
    };
    expect(pagina).toMatchObject({ page: 1, pageSize: 20 });
    expect(pagina.total).toBeGreaterThanOrEqual(1);
    expect(pagina.items.every((item) => item.tripId !== viajeAjeno)).toBe(true);
    expect(segundaPagina.status).toBe(200);
    expect((segundaPagina.body.data as { page: number; pageSize: number }).page).toBe(2);
    expect((segundaPagina.body.data as { page: number; pageSize: number }).pageSize).toBe(1);
    expect(ajeno.status).toBe(404);
    expect(ajeno.body.code).toBe('NOT_FOUND');
  });

  it('AC-009: CONFIRM_PAYMENT aprueba, avanza updated_at y rechaza un segundo cierre', async () => {
    const viaje = await crearViaje(pasajero.userId, 'USD', 'COMPLETADO', '12.00');
    const creado = await crearPago(tokenPasajero, viaje, clave('confirmar'));
    expect(creado.status, creado.raw).toBe(200);
    await new Promise<void>((resolve) => setTimeout(resolve, 15));

    const confirmado = await ejecutar(tokenOperador, 'CONFIRM_PAYMENT', {
      paymentId: pago(creado).id,
    });
    expect(confirmado.status, confirmado.raw).toBe(200);
    expect(pago(confirmado)).toMatchObject({ status: 'APPROVED', tripId: viaje });
    expect(Date.parse(pago(confirmado).updatedAt)).toBeGreaterThan(
      Date.parse(pago(creado).createdAt),
    );

    const repetido = await ejecutar(tokenOperador, 'CONFIRM_PAYMENT', {
      paymentId: pago(creado).id,
    });
    expect(repetido.status).toBe(409);
    expect(detalle(repetido)).toBe('PAYMENT_STATE_CONFLICT');
  });

  it('AC-010: dos confirmaciones concurrentes dejan exactamente un aprobado', async () => {
    const viaje = await crearViaje(pasajero.userId, 'USD', 'COMPLETADO', '13.00');
    const creado = await crearPago(tokenPasajero, viaje, clave('carrera'));
    expect(creado.status, creado.raw).toBe(200);

    const respuestas = await Promise.all([
      ejecutar(tokenOperador, 'CONFIRM_PAYMENT', { paymentId: pago(creado).id }),
      ejecutar(tokenOperador, 'CONFIRM_PAYMENT', { paymentId: pago(creado).id }),
    ]);

    expect(respuestas.filter((respuesta) => respuesta.status === 200)).toHaveLength(1);
    expect(
      respuestas.filter(
        (respuesta) => respuesta.status === 409 && detalle(respuesta) === 'PAYMENT_STATE_CONFLICT',
      ),
    ).toHaveLength(1);
    expect(
      await contar(
        "SELECT count(*)::int AS n FROM pago_viaje WHERE viaje_id = $1 AND estado_pago = 'APROBADO'",
        [viaje],
      ),
    ).toBe(1);
  });

  it('AC-012: un segundo aprobado del mismo viaje responde 409 PAYMENT_ALREADY_APPROVED', async () => {
    const viaje = await crearViaje(pasajero.userId, 'USD', 'COMPLETADO', '14.00');
    const primero = await crearPago(tokenPasajero, viaje, clave('aprobado-1'));
    const segundo = await crearPago(tokenPasajero, viaje, clave('aprobado-2'));
    expect(primero.status).toBe(200);
    expect(segundo.status).toBe(200);

    const aprobado = await ejecutar(tokenOperador, 'CONFIRM_PAYMENT', {
      paymentId: pago(primero).id,
    });
    const conflictivo = await ejecutar(tokenOperador, 'CONFIRM_PAYMENT', {
      paymentId: pago(segundo).id,
    });

    expect(aprobado.status, aprobado.raw).toBe(200);
    expect(conflictivo.status).toBe(409);
    expect(detalle(conflictivo)).toBe('PAYMENT_ALREADY_APPROVED');
  });

  it('AC-011: rechazar conserva la fila, ecoa reason y permite reintentar con la misma clave', async () => {
    const viaje = await crearViaje(pasajero.userId, 'USD', 'COMPLETADO', '9.00');
    const idempotencyKey = clave('rechazo');
    const creado = await crearPago(tokenPasajero, viaje, idempotencyKey);
    expect(creado.status, creado.raw).toBe(200);
    await new Promise<void>((resolve) => setTimeout(resolve, 15));

    const rechazado = await ejecutar(tokenOperador, 'REJECT_PAYMENT', {
      paymentId: pago(creado).id,
      reason: 'Datos incorrectos',
    });
    expect(rechazado.status, rechazado.raw).toBe(200);
    expect(pago(rechazado)).toMatchObject({
      status: 'REJECTED',
      reason: 'Datos incorrectos',
    });
    expect(Date.parse(pago(rechazado).updatedAt)).toBeGreaterThan(
      Date.parse(pago(creado).createdAt),
    );
    expect(
      await contar('SELECT count(*)::int AS n FROM pago_viaje WHERE id = $1', [pago(creado).id]),
    ).toBe(1);

    const columnas = await db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'pago_viaje'`,
    );
    expect(columnas.rows.map((fila) => fila.column_name)).not.toContain('reason');

    const reintento = await crearPago(tokenPasajero, viaje, idempotencyKey);
    expect(reintento.status, reintento.raw).toBe(200);
    expect(pago(reintento).id).not.toBe(pago(creado).id);
    expect(pago(reintento).status).toBe('PENDING');
    expect(
      await contar(
        "SELECT count(*)::int AS n FROM pago_viaje WHERE idempotency_key = $1 AND estado_pago = 'RECHAZADO'",
        [idempotencyKey],
      ),
    ).toBe(1);
  });

  it('AC-016: un perfil sin permiso responde 403 sin ejecutar el BO', async () => {
    const viaje = await crearViaje(pasajero.userId, 'USD', 'COMPLETADO', '8.00');
    const sinPermisoCrear = await crearPago(tokenOperador, viaje, clave('403-crear'));
    const creado = await crearPago(tokenPasajero, viaje, clave('403-confirmar'));
    const sinPermisoConfirmar = await ejecutar(tokenPasajero, 'CONFIRM_PAYMENT', {
      paymentId: pago(creado).id,
    });

    expect(sinPermisoCrear.status).toBe(403);
    expect(sinPermisoCrear.body.code).toBe('FORBIDDEN');
    expect(
      await contar('SELECT count(*)::int AS n FROM pago_viaje WHERE viaje_id = $1', [viaje]),
    ).toBe(1);
    expect(sinPermisoConfirmar.status).toBe(403);
    expect(
      await contar(
        "SELECT count(*)::int AS n FROM pago_viaje WHERE id = $1 AND estado_pago = 'PENDIENTE'",
        [pago(creado).id],
      ),
    ).toBe(1);
  });
});
