# ADR-0003: `cache-service` como almacén propio de mapas RBAC y revocaciones

- **Estado:** Aceptada (2026-11-18)
- **Fecha:** 2026-11-17
- **Enmienda:** Constitución 4.0.0 (Arts. 1.1, 1.3, 1.4, 3.2, 3.3, 3.7, 4.1, 5.2, 9.6)

## Contexto

Hasta la v3.0.0, `auth-service` cargaba en RAM el `ActionMap`, el `PermissionMethodMap` y el `RevokedTokensSet`, y cada microservicio lo consultaba por gRPC en cada petición. Eso mezclaba dos cargas muy distintas en un mismo proceso: la **identidad** (login con argon2id, costoso en CPU) y la **autorización** (consultas en memoria, muy frecuentes y baratas). Además obligaba a `auth-service` a ser una sola réplica y hacía que su reinicio o su saturación afectara a la autorización de todos los servicios.

## Decisión

Crear un microservicio dedicado, `cache-service`, que actúa como el "Redis" propio del proyecto:

- Carga desde Neon, en solo lectura, el RBAC (`subsistema`, `clase`, `metodo`, `perfil`, `permiso_metodo`) y mantiene en RAM `ActionMap`, `PermissionMethodMap`, `RevokedTokensSet` y `RevokedUsersMap`.
- Expone `proto/cache.proto`: `ResolveAndAuthorizeAction` para **todos** los servicios (incluido `auth-service`) y `RevokeToken`, `RevokeUserTokens` y `ReloadPermissions` solo para `auth-service`, protegidos con una credencial interna.
- `auth-service` queda **sin estado en RAM**; solo escribe en `cache-service` cuando algo cambia (logout, cambio de perfiles, administración del RBAC).
- Para no usar HTTP entre servicios (Art. 1.2), `auth-service` agrega el RPC `GetJwks` en `proto/auth.proto`, y los consumidores obtienen por ahí las claves públicas.
- `cache-service` es una sola réplica y se implementa primero (solo depende de la base de datos).

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Mantener los mapas en `auth-service` (estado anterior) | Acopla identidad y autorización, impide escalar `auth-service` y lo convierte en punto único de fallo de ambas cosas |
| Redis externo | Un componente más que operar y pagar; la constitución lo prohíbe sin enmienda y el volumen no lo justifica |
| Caché local en cada servicio con invalidación por *push* | Elimina el salto de red, pero exige un mecanismo de invalidación en cada servicio y complica la coherencia |
| `auth-service` empuja un *snapshot* a `cache-service` (sin acceso a la BD) | Más desacoplado en datos, pero `cache-service` no arrancaría si `auth-service` está caído |

## Consecuencias

**Positivas**
- El pico de CPU de un login ya no degrada la autorización de los demás servicios.
- `auth-service` puede reiniciarse o escalar sin afectar a los tokens ya emitidos.
- Un único punto para las reglas de autorización y las revocaciones.

**Negativas / riesgos**
- Un servicio más (contenedor, despliegue, monitoreo).
- `cache-service` queda en el camino de **cada** petición: si cae, todo falla cerrado con 503. Mitigación: es pequeño, sin lógica de negocio y con `/readyz` estricto.
- Las revocaciones viven solo en RAM: un reinicio las pierde. Mitigación: tokens de 15 min y rechazo de tokens con `iat` anterior al arranque.
- `cache-service` depende de la estructura de las tablas RBAC (acoplamiento de esquema, solo lectura).
- Los envíos de `auth-service` a `cache-service` son *best effort*; la recarga periódica (`CACHE_REFRESH_SECONDS`) cubre los permisos, no las revocaciones puntuales.
