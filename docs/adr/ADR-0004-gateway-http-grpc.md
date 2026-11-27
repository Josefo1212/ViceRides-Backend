# ADR-0004: Gateway con traductor HTTP → gRPC detrás de Nginx

- **Estado:** Aceptada (2026-11-22)
- **Fecha:** 2026-11-22
- **Enmienda:** Constitución 5.0.0 (Arts. 1.1, 1.2, 1.5, 4.1, 5.2)

## Contexto

La Fase 0 cerrada en `000-gateway-docker` dejó a Nginx como único borde HTTP/WS y enrutó cada `POST /api/<servicio>/execute` directamente al HTTP del servicio. El contrato externo es estable, pero el borde no puede evolucionar hacia una única frontera de protocolos sin tocar a los servicios. Se necesita probar la conversión HTTP → gRPC sin romper a los clientes ni mover la validación de seguridad.

## Decisión

- Nginx **sigue siendo el punto de entrada**: conserva `:8080`, el rate limit, `x-request-id`, `/healthz`, las respuestas `503` y el proxy del upgrade WebSocket a `api-viajes`.
- Detrás de Nginx se añade un traductor TypeScript en `gateway/src/`, escuchando solo en `127.0.0.1:3000`, que convierte únicamente `POST /api/auth/execute` y `POST /api/viajes/execute` al RPC `Execute` del servicio correspondiente.
- El RPC `Execute` es **aditivo**: `AuthService.Execute` se añade a `proto/auth.proto` y se crea `proto/viajes.proto`, propiedad de `api-viajes`. El traductor guarda copias de solo lectura.
- El gateway **no valida** JWT ni RBAC: propaga `authorization`, `x-request-id` e `idempotency-key` en metadata gRPC. La autorización sigue en el pipeline `verifyJwt → authRbac → idempotency → validate → executeMethod` de cada servicio, ahora compartido por el transporte HTTP y el gRPC.
- El contrato externo `{ action, params }` → `{ ok: true, data }` y `application/problem+json` no cambia. Las rutas `/`, `/api/delivery/` y `cache-service` siguen cerradas; los puertos internos no se publican.
- `docker-compose.yml` mantiene un solo servicio `gateway` (Nginx); el traductor se ejecuta con `pnpm`. No hay Dockerfiles de microservicios ni imágenes propias nuevas.
- La estructura de `gateway/` se reconoce como excepción análoga a `cache-service`: tiene `src/`, `proto/`, `config/`, `grpc/`, `lib/`, `routes/`, `services/` y `test/`, pero no `bo/`, `dtos/`, `security/` ni `POST /execute` propio.

## Enmienda (2026-11-26): delivery

Se aplica el mismo patrón a `api-delivery`: `DeliveryService.Execute` es un RPC
propio del servicio (copia de solo lectura en el gateway), el traductor acepta
`X-Gateway-Service: delivery` y Nginx publica `/api/delivery/execute` y el
prefijo `/api/delivery/` hacia el HTTP del servicio. El handler gRPC reutiliza
`POST /execute` por `app.inject()`, de modo que la validación sigue en una sola
frontera. La frase del texto original que dejaba `/api/delivery/` en `503` queda
sustituida por esta enmienda; el resto de la decisión no cambia.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Sustituir Nginx por el gateway Node | Perdería el rate limit, el `x-request-id`, el `healthz` y el proxy WS ya verificados; ampliaría el alcance. |
| Traducir en Nginx (`grpc_pass`) | Nginx no puede construir el envelope `params`/`data` ni reconstruir `problem+json` sin lógica de aplicación. |
| HTTP entre servicios | La constitución lo prohíbe (Art. 1.2) y ya existe el canal gRPC. |
| Duplicar el pipeline de seguridad en el RPC | Riesgo de divergencia en RBAC, idempotencia y validación; se prefiere reutilizar los mismos middlewares. |

## Consecuencias

**Positivas**
- El front no cambia: Conserva `POST /api/<servicio>/execute`.
- Un único lugar para la conversión de protocolo; los servicios mantienen su lógica de negocio y su seguridad.
- Los errores y el `x-request-id` se preservan de extremo a extremo.

**Negativas / riesgos**
- Un proceso más en desarrollo (Nginx + traductor), gestionado por `scripts/run-local.sh`.
- `google.protobuf.Struct` exige conversión explícita entre JSON y el wire format de protobuf; se aísla en utilidades `struct.ts` de cada proyecto.
- La enmienda toca la constitución y `agent.md`; queda registrada en `bitacora.md` y trazada a la spec `001-gateway-http-grpc`.

## Compatibilidad

Los RPC existentes (`GetUserContext`, `GetJwks`, `GetPersonasContext`, `ResolveAndAuthorizeAction`, etc.) no cambian. Los mensajes `Execute` son nuevos y usan números de campo desde 1 en mensajes nuevos, por lo que no hay reutilización ni renumeración (Art. 4.1).
