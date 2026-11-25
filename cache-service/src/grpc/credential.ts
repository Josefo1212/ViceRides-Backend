import { createHash, timingSafeEqual } from 'node:crypto';
import type { Metadata } from '@grpc/grpc-js';

/** Clave de metadata de la credencial interna de escritura (Art. 3.7). */
export const CREDENTIAL_HEADER = 'x-cache-token';

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/**
 * Comparación en **tiempo constante**. Se comparan digests SHA-256 para que
 * `timingSafeEqual` reciba siempre buffers de la misma longitud: nunca lanza por
 * longitudes distintas y no filtra la longitud del secreto.
 */
export const safeEqual = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));

/**
 * `true` si la metadata trae la credencial interna correcta (Art. 3.7). El valor
 * nunca se registra ni se propaga: solo se devuelve un booleano.
 */
export const isWriteAuthorized = (metadata: Metadata, expected: string): boolean => {
  const token = metadata
    .get(CREDENTIAL_HEADER)
    .find((value): value is string => typeof value === 'string');
  return token !== undefined && safeEqual(token, expected);
};
