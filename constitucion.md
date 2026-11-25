Constitución del Proyecto — ViceRides Super-App (Backend)

Versión: 5.0.0 · Ratificada: 2026-11-16 · Última enmienda: 2026-11-22 · Alcance: auth-service, cache-service, api-viajes, api-delivery, api-gateway, etl-worker

Este documento contiene los principios no negociables del backend. Toda spec, plan, tarea y línea de código DEBE cumplirlo. Si una spec entra en conflicto con esta constitución, gana la constitución y la spec se corrige.

Palabras normativas: DEBE / NO DEBE (obligatorio), DEBERÍA (recomendado, requiere justificación para omitirlo).

Artículo I — Arquitectura y fronteras

1.1 Servicios autorizados. Solo existen estos componentes. Agregar otro requiere una enmienda (Art. X).

Componente	Puertos	Responsabilidad	Datos propios
api-gateway (Nginx + traductor HTTP→gRPC interno)	Nginx :8080; traductor :3000 (solo interno)	Único punto de entrada HTTP/WS: enrutamiento, rate limit, soporte WebSocket y traducción de los dos `POST /execute` a gRPC. El traductor no valida JWT/RBAC	Ninguno
auth-service	HTTP :3001, gRPC :50051	Identidad, sesiones, JWT/JWKS, administración del RBAC (CRUD), catálogo geográfico (entidad_federal, ciudad). Sin estado en RAM	Neon (tablas de identidad, sesiones, RBAC y geografía)
cache-service	gRPC :50052, HTTP :3004 (solo health)	Almacén propio en RAM: mapas RBAC (ActionMap, PermissionMethodMap) y revocaciones (RevokedTokensSet, RevokedUsersMap). Resuelve y autoriza actions. Solo interno	Ninguno persistente; carga el RBAC de Neon en solo lectura
api-viajes	HTTP/WS :3002	Viajes, flota, conductores, vehículos, zonas, pagos	Neon (tablas de viajes, flota, zonas y pagos)
api-delivery	HTTP/WS :3003	Comercios, productos, pedidos, repartidores	MongoDB Atlas db_delivery
etl-worker	—	Extract → Transform → Load hacia el DW	Solo lectura en OLTP; escritura en el DW
frontend-pwa	—	Cliente (fuera del alcance de este repositorio de backend)	—

1.2 Protocolos.

Navegador ↔ Nginx: HTTP/1.1 + WebSocket. Nginx es el único punto de entrada y **no traduce protocolos ni valida JWT/RBAC**: enruta por prefijo, aplica rate limit, propaga `x-request-id` y proxya el upgrade WS. Para `POST /api/auth/execute` y `POST /api/viajes/execute`, Nginx reenvía a un traductor HTTP→gRPC interno (`127.0.0.1:3000`) que llama al RPC `Execute` del servicio y reconstruye `problem+json`. El contrato externo no cambia.
Servicio ↔ servicio: exclusivamente gRPC (Protobuf sobre HTTP/2) dentro de la red privada `superapp_net`. El gateway → servicio también es gRPC y usa el mismo contrato propio del servicio.
Los puertos gRPC (:50051, :50052, :50053), el HTTP del traductor (:3000) y el HTTP de cache-service (:3004) NO DEBEN publicarse en el host ni enrutarse desde el exterior. El HTTP de cache-service existe solo para los healthchecks de Docker.
NO DEBE existir comunicación HTTP/REST entre microservicios.

1.3 Una base de datos, un dueño lógico.

Todas las tablas relacionales de Neon residen en el esquema public sin roles ni triggers almacenados; el aislamiento se garantiza a nivel de aplicación y consultas en queries.yaml.
api-viajes NO DEBE escribir (INSERT/UPDATE/DELETE) sobre las tablas de identidad/RBAC (persona, usuario, perfil, subsistema, clase, metodo). Solo puede referenciar persona y usuario mediante llaves foráneas y consultar datos de usuario por gRPC.
api-delivery NO DEBE conectarse a Neon; obtiene el contexto de usuario exclusivamente por gRPC.
cache-service solo ejecuta SELECT sobre subsistema, clase, metodo, perfil y permiso_metodo. NUNCA escribe en Neon.

1.4 Estado y escalado.

cache-service es el único componente que mantiene estado compartido en RAM (Map/Set) y DEBE ejecutarse como una sola réplica. Escalarlo horizontalmente exige una enmienda que resuelva la invalidación entre réplicas.
auth-service, api-viajes y api-delivery NO DEBEN mantener cachés de permisos ni de revocaciones. auth-service queda sin estado y puede escalar.
NO DEBE introducirse Redis ni otro almacén de estado compartido externo sin enmienda; cache-service es el almacén propio del proyecto.
Tras un reinicio, cache-service pierde las revocaciones en RAM. DEBERÍA rechazar (401) los tokens con iat anterior a su arranque, para forzar un refresh, de modo que ninguna revocación perdida quede vigente.

1.5 Independencia de proyectos. Cada servicio es un proyecto autónomo: su propio package.json y pnpm-lock.yaml, su propio Dockerfile cuyo contexto de build es únicamente su carpeta, sus propias migraciones, pruebas y documentación. NO DEBE existir código, dependencia local ni workspace compartido entre servicios. Las utilidades pequeñas (errores, configuración, servicios de apoyo) se duplican en cada servicio. El contrato gRPC se distribuye según el Art. 4.1.

Excepción: el `api-gateway` es un borde compuesto por Nginx y un traductor HTTP→gRPC, no un microservicio. El traductor es un proyecto pnpm independiente sin workspaces, no ejecuta actions, no tiene Dockerfile propio y se gestiona con `pnpm` y `scripts/run-local.sh`. Su estructura se rige por la excepción del Art. 5.2.

Artículo II — Datos

2.1 PostgreSQL (Neon).

Esquema public único, sin triggers ni funciones almacenadas (PL/pgSQL); las reglas de negocio, validaciones de transición de estado, cálculos derivados (monto_total, calificacion_promedio) y actualización de updated_at = now() se ejecutan explícitamente en los BO del backend dentro de transacciones SQL cuando corresponda.
Llaves primarias: UUID (gen_random_uuid()) para identidad, sesiones y transacciones; INT GENERATED ALWAYS AS IDENTITY para catálogos y RBAC.
Marcas de tiempo: TIMESTAMPTZ. Estados y clasificaciones cerradas: ENUM nativo (CREATE TYPE ... AS ENUM).
Dinero: NUMERIC, nunca float. Todo monto viaja con su moneda.
El esquema base es db/init.sql. Cada servicio es dueño de las migraciones de sus propias tablas, versionadas y solo hacia adelante. Una migración ya aplicada NO DEBE editarse.
Conexión con sslmode=require usando el endpoint pooled en runtime y el directo en migraciones.

2.2 Llave de cruce. persona.email (minúsculas, único, NOT NULL) es la llave natural entre Viajes, Delivery y el Data Warehouse. Ningún servicio DEBE alterarla ni almacenarla en otro formato.

2.3 MongoDB (Atlas).

Todo documento DEBE incluir: email del usuario (cuando aplique), createdAt, updatedAt, estado (valor de un conjunto cerrado definido en la spec) y schemaVersion.
Los índices se declaran en código y en la spec; no se crean manualmente.
Los montos se guardan como Decimal128, nunca como Number.

2.4 Borrado. Las entidades leídas por el ETL NO DEBEN borrarse físicamente; se usa un estado o bandera de baja (activo, estado).

2.5 Acceso a datos en PostgreSQL.

SQL puro, sin ORM. Las sentencias viven en un archivo queries.yaml por subsistema (src/bo/<Subsistema>/queries.yaml), cargado y tipado por el loader.ts de esa misma carpeta.
Cada entrada declara description, params (orden de $1..$n) y sql. El código pasa los parámetros por nombre; el loader los ordena.
El loader.ts DEBE validar el catálogo con Zod al arrancar, y fallar de inmediato si falta una query o si el $n más alto no coincide con params.length.
Prohibida la concatenación de SQL. Los filtros opcionales usan ($1::tipo IS NULL OR campo = $1); los ordenamientos variables se resuelven con queries distintas, nunca con un ORDER BY armado desde la entrada.
Los BO NO DEBEN usar sentencias preparadas con nombre (name) por compatibilidad con el endpoint pooled de Neon.
cache-service no tiene BO: sus queries viven en src/cache/queries.yaml, con su propio loader.ts y las mismas reglas.
Artículo III — Seguridad

3.1 Credenciales. Contraseñas con argon2id. Nunca se registran en logs, respuestas ni errores.

3.2 Tokens y sesión.

Access token JWT firmado con clave asimétrica (EdDSA o RS256), vida corta (por defecto 15 min). Claims mínimos: iss, aud, sub (usuario.id), email, perfiles (perfilId[]), jti, iat, exp.
auth-service publica la clave pública en /.well-known/jwks.json (acceso externo). Los demás servicios obtienen las claves por gRPC (GetJwks, al arrancar y ante un kid desconocido) y verifican la firma localmente.
No existe sesión de servidor para el access token. El único estado consultado por petición son las revocaciones (jti y usuario) en la RAM de cache-service.
Refresh token opaco, guardado solo como hash SHA-256 (token_hash), con rotación en cada uso y detección de reutilización: si un token ya reemplazado se presenta de nuevo, se revoca toda la familia_id.
El refresh token viaja en cookie HttpOnly; Secure; SameSite con Path restringido a /api/auth.

3.3 Autorización (RBAC por actions).

Deny by default: sin permiso explícito, se rechaza.
Los nombres de subsistema, clase y metodo DEBEN cumplir ^[a-zA-Z0-9]+$.
Cada acción pública es una action (metodo.action, VARCHAR(80) NOT NULL UNIQUE, formato ^[A-Z][A-Z0-9_]*$) asociada a un único (subsistema, clase, metodo).
La llave de permiso es Subsistema_Clase_metodo_perfilId.
El cliente solo envía la action. Subsistema, clase y método NUNCA provienen de la entrada del usuario: se obtienen del ActionMap de cache-service, cargado desde la base de datos.
Cada petición a POST /execute DEBE, en este orden: (1) verificar la firma y expiración del JWT localmente, (2) resolver y autorizar la action llamando por gRPC a cache-service (ResolveAndAuthorizeAction); esto aplica a todos los servicios, incluido auth-service, (3) validar params con el esquema Zod de esa action, (4) ejecutar el método por el motor de reflexión (Art. 4.5).
Si cache-service no responde, el servicio falla cerrado (rechaza con 503). Token o usuario revocado responde 401; sin permiso, 403. Nunca se permite por defecto.
Un cambio en los perfiles o permisos de un usuario DEBE invalidar sus tokens vigentes: auth-service lo notifica con RevokeUserTokens, y cache-service rechaza los tokens de ese usuario con iat anterior a esa marca.

3.4 Protección contra abuso. Rate limit en /api/auth/ en el gateway. Bloqueo temporal por intentos_fallidos / bloqueado_hasta. Los mensajes de error de login NO DEBEN revelar si el usuario existe.

3.5 Secretos y configuración.

Todo secreto va en variables de entorno (.env cargado con dotenv en src/config/env.ts); NO DEBE existir ningún secreto en el repositorio.
Cada servicio valida su configuración al arrancar con un esquema Zod y falla de inmediato si falta algo.
El ETL usa credenciales de solo lectura sobre las bases operativas.

3.6 Validación. Toda entrada externa (HTTP, WS, gRPC) se valida con un esquema en la frontera. Cada action DEBE tener su esquema Zod en src/dtos/; una action sin esquema registrado NO se ejecuta.

3.7 Escrituras al cache-service. Los RPC de escritura (RevokeToken, RevokeUserTokens, ReloadPermissions) solo los invoca auth-service y exigen una credencial interna enviada en la metadata gRPC, validada contra una variable de entorno. Un RPC de escritura sin credencial válida se rechaza. La credencial NO DEBE registrarse en logs.

Artículo IV — Contratos

4.1 gRPC.

Cada contrato tiene un único dueño, que mantiene su .proto en proto/. Los consumidores guardan una copia de solo lectura en su propio proto/, sincronizada con scripts/sync-proto.sh y nunca editada a mano.
proto/auth.proto: dueño auth-service; copia en api-viajes y api-delivery. RPC: GetUserContext({ userId }), GetJwks({}), GetPersonasContext({ personaIds }) y Execute({ action, params }) (aditivo, para el traductor del gateway).
proto/viajes.proto: dueño api-viajes; copia de solo lectura en gateway. RPC: Execute({ action, params }).
proto/cache.proto: dueño cache-service; copia en auth-service, api-viajes y api-delivery.
Lectura (todos los consumidores): ResolveAndAuthorizeAction({ jti, userId, iat, perfilIds, action }) → { allowed, subsistema, clase, metodo, reason }, con reason en OK | REVOKED | FORBIDDEN | UNKNOWN_ACTION.
Escritura (solo auth-service, Art. 3.7): RevokeToken({ jti, expiresAt }), RevokeUserTokens({ userId, since }) y ReloadPermissions({}).
Se carga en runtime con @grpc/proto-loader (keepCase: true) y se tipa con interfaces TypeScript explícitas escritas a mano. No hay paso de generación de código. Como keepCase conserva los nombres tal cual, los campos del .proto se declaran en camelCase.
Los cambios DEBEN ser compatibles hacia atrás (campos nuevos con números nuevos, nunca reutilizar ni renumerar). Se verifican con las pruebas de contrato (Art. 6.4) y con aprobación humana (Art. 9.5).

4.2 HTTP y actions.

Contrato externo único por servicio: POST /api/<servicio>/execute con cuerpo { "action": "NOMBRE_ACCION", "params": { ... } }. El cliente NO conoce la estructura interna de carpetas ni de clases del backend.
Respuesta exitosa: { "ok": true, "data": ... }. Errores en formato RFC 9457 (application/problem+json) con un code estable.
Excepción: auth-service expone además rutas HTTP explícitas, porque manejan cookies y emisión de tokens: /login, /register, /refresh, /logout y /.well-known/jwks.json.
Todos los servicios exponen /healthz y /readyz sin autenticación.
Las actions se nombran UPPER_SNAKE_CASE. Un cambio incompatible en los params de una action exige una action nueva.
Fechas en ISO-8601 UTC. Dinero como cadena decimal + moneda. Las colecciones se paginan siempre (parámetros de paginación dentro de params).
Las actions no idempotentes críticas (solicitar viaje, crear pago, crear pedido) DEBEN aceptar Idempotency-Key.

4.3 WebSocket. Se autentican al conectar con el access token; los mensajes se validan con esquema y llevan un type versionado.

4.4 Glosario de nombres. Base de datos en español snake_case; código, actions, params y mensajes gRPC en inglés camelCase. Los BO son la única capa que traduce entre ambos.

BD	Código
viaje	trip
conductor	driver
pasajero	passenger
vehículo	vehicle
zona	zone
pago	payment
perfil	profile

4.5 Motor de ejecución por reflexión (src/security/Security.ts). Cada servicio tiene su propio motor, con estas reglas:

Al arrancar, refreshBo() escanea src/bo/ y registra en BoMap cada clase <Subsistema>/<Clase>. Solo se registran archivos <Clase>.ts en PascalCase; loader.ts y cualquier archivo auxiliar quedan excluidos.
subsistema, clase y metodo se validan contra ^[A-Za-z0-9]+$ antes de cualquier carga.
El módulo se carga con import() dinámico solo desde una ruta registrada en BoMap; la clase se guarda en ClaseCache.
NO DEBE ejecutarse constructor. El método DEBE ser propiedad propia del prototipo de la clase (Object.prototype.hasOwnProperty.call(Clase.prototype, metodo)); nunca uno heredado de Object.
El BO se instancia como new Clase(db, userContext) con userContext = { usuarioId, email, perfiles, requestId }. NUNCA se le pasa el request ni el reply de Fastify.
ErrorNegocio se traduce a problem+json; cualquier otro error se registra y se responde como 500 genérico sin detalles internos.
Artículo V — Calidad de código

5.1 TypeScript con strict: true. Prohibido any implícito y @ts-ignore sin comentario justificado.

5.2 Estructura modular. Cada servicio sigue la misma estructura (bo/, config/, database/, dtos/, errors/, grpc/, lib/, middlewares/, routes/, security/, services/). bo/ es un espejo del RBAC: una carpeta por subsistema, una clase por clase de negocio. Las dependencias apuntan así: routes/grpc/middlewares → security → bo → database. Un BO NO DEBE importar nada de routes, middlewares ni grpc. lib/ contiene utilidades transversales sin estado de negocio (logger, formato de errores); puede ser importada por cualquier capa y NO DEBE importar de bo/ ni de routes/.

Excepción: cache-service no ejecuta actions, así que no tiene bo/, dtos/, security/ ni POST /execute. Su estructura es cache/ (almacén en RAM y queries), config/, database/, grpc/, lib/, routes/ (solo health) y services/.

Excepción: `gateway/` no ejecuta actions: Nginx es el borde y el traductor solo convierte los dos `POST /execute` a gRPC. Su estructura es `proto/` (copias de solo lectura), `src/config/`, `src/grpc/`, `src/lib/`, `src/routes/`, `src/services/`, `src/server.ts` y `test/`; no tiene `bo/`, `dtos/`, `security/` ni `POST /execute` propio.

5.3 Ninguna regla de negocio en routes, middlewares ni handlers gRPC; vive en los BO. Las transiciones de estado (viaje, pago, pedido) se implementan como máquinas de estado explícitas dentro del BO correspondiente.

5.4 Errores de dominio tipados con ErrorNegocio; nunca se lanzan cadenas. Ningún error interno se expone al cliente.

5.5 Lint, formato y typecheck DEBEN pasar sin advertencias antes de cualquier fusión.

Artículo VI — Pruebas

6.1 Test-first por spec. Cada criterio de aceptación de una spec DEBE tener al menos una prueba trazable (AC-xxx en el nombre o en el comentario).

6.2 Las pruebas de lógica de negocio y de máquinas de estado son unitarias y sin I/O. Las de integración corren contra la base de datos PostgreSQL de desarrollo ya existente (Neon), sin contenedores; api-delivery usa su base MongoDB de desarrollo. Nunca se apunta a producción ni al Data Warehouse (ver 6.3 y ADR-0001).

6.3 NO DEBEN ejecutarse pruebas ni migraciones de desarrollo contra Neon ni Atlas de producción o del Data Warehouse.

6.4 Cada contrato gRPC (auth.proto y cache.proto) tiene pruebas de contrato entre cliente y servidor.

6.5 Cada servicio con PostgreSQL DEBE tener una prueba de integración que valide todas las queries de queries.yaml contra una base real (por ejemplo con PREPARE), para detectar tablas o columnas inexistentes.

Artículo VII — Operación

7.1 Docker. Imágenes multi-stage, usuario no root, HEALTHCHECK, sin secretos en la imagen. Todos los servicios en superapp_net. Como tsc no copia archivos que no son TypeScript, el Dockerfile DEBE copiar explícitamente a dist/ los queries.yaml y los .proto que el servicio use.

7.2 Salud. Cada servicio expone /healthz (vivo) y /readyz (dependencias listas). /readyz de cache-service responde listo solo después de la primera carga completa de los mapas.

7.3 Logs. JSON estructurado (pino). Se propaga un x-request-id desde el gateway por HTTP y por metadata gRPC, y llega al BO dentro de userContext.requestId. Prohibido registrar contraseñas, tokens, hashes o PII innecesaria.

7.4 Resiliencia. Toda llamada externa lleva timeout. Los reintentos solo se aplican a operaciones idempotentes, con backoff. Se asume que Neon y Atlas M0 pueden tener arranque en frío y límites de conexión: los pools son pequeños y configurables.

7.5 Apagado ordenado. Los servicios atienden SIGTERM: dejan de aceptar tráfico, terminan lo en curso y cierran conexiones.

Artículo VIII — Integración con el Data Warehouse

8.1 Toda tabla o colección transaccional DEBE poder extraerse de forma incremental (updated_at / updatedAt como marca de agua).

8.2 Los estados de Viajes y Delivery se homologan en el ETL, no en las aplicaciones. Cada spec que defina estados DEBE incluir su mapeo propuesto al estado homologado.

8.3 Un cambio en el esquema operativo que afecte al ETL DEBE listarse en la sección Impacto en DW de su plan.

Artículo IX — Proceso SDD y gobernanza

9.1 Sin spec aprobada no hay código. El flujo es: constitución → spec → plan → tasks → implementación. Cada fase tiene una compuerta de aprobación humana.

9.2 Verificación de constitución. Todo plan.md DEBE incluir una sección Constitution Check donde se confirme, artículo por artículo, que el diseño cumple esta constitución, o se justifique una excepción.

9.3 Trazabilidad. Cada tarea referencia los requisitos (FR-xxx) y criterios (AC-xxx) que satisface. Cada commit referencia su tarea.

9.4 Ambigüedad. Lo que no esté especificado se marca [NEEDS CLARIFICATION] y se pregunta. No se inventan requisitos.

9.5 Límites del agente de IA. El agente NO DEBE modificar constitucion.md, migraciones ya aplicadas, archivos .env ni credenciales. Los cambios a contratos .proto, a esquemas de base de datos y al catálogo de actions (metodo.action) requieren aprobación explícita del humano.

9.6 Orden de implementación. cache-service → auth-service → api-viajes → api-delivery. No se inicia un servicio sin que el anterior cumpla su Definition of Done, salvo acuerdo explícito.

Artículo X — Enmiendas

Una enmienda requiere: (1) un ADR en docs/adr/ con contexto, decisión y consecuencias; (2) incremento de versión de este documento (SemVer: mayor si cambia un principio, menor si se añade, parche si se aclara); (3) aprobación del responsable del proyecto. Mientras no se apruebe, rige el texto vigente.

Historial de enmiendas
Versión	Fecha	Cambio	ADR
2.0.0	2026-11-16	Esquema único public sin roles ni triggers; SQL puro con queries.yaml; estructura modular por subsistema; contrato por actions	ADR-0001
3.0.0	2026-11-16	Art. 6.2: integración contra la BD de desarrollo (Neon), sin contenedores. Se normalizan las referencias de schema (metodo.action, sin prefijo auth.) y se añade lib/ a la estructura del Art. 5.2	ADR-0001, ADR-0002
4.0.0	2026-11-17	Nuevo cache-service (almacén propio en RAM): los mapas RBAC y las revocaciones salen de auth-service, que queda sin estado; contrato cache.proto; GetJwks por gRPC; credencial interna para escrituras (Arts. 1.1, 1.3, 1.4, 3.2, 3.3, 3.7, 4.1, 5.2, 9.6)	ADR-0003
5.0.0	2026-11-22	Gateway con traductor HTTP→gRPC detrás de Nginx: RPC `Execute` aditivos en auth-service y api-viajes, pipeline de seguridad reutilizado y excepción de estructura para `gateway/` (Arts. 1.1, 1.2, 1.5, 4.1, 5.2)	ADR-0004