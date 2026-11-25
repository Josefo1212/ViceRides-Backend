import { Metadata } from '@grpc/grpc-js';
import { describe, expect, it } from 'vitest';
import { CREDENTIAL_HEADER, isWriteAuthorized, safeEqual } from '../../src/grpc/credential.js';

const SECRET = 'secreto-de-prueba';

const withToken = (value: string): Metadata => {
  const metadata = new Metadata();
  metadata.set(CREDENTIAL_HEADER, value);
  return metadata;
};

describe('grpc/credential', () => {
  it('AC-009: acepta la credencial correcta', () => {
    expect(isWriteAuthorized(withToken(SECRET), SECRET)).toBe(true);
  });

  it('AC-009: rechaza credencial ausente, incorrecta o de distinta longitud', () => {
    expect(isWriteAuthorized(new Metadata(), SECRET)).toBe(false);
    expect(isWriteAuthorized(withToken('otro'), SECRET)).toBe(false);
    expect(isWriteAuthorized(withToken('mucho-mas-larga-que-el-secreto'), SECRET)).toBe(false);
    expect(isWriteAuthorized(withToken(''), SECRET)).toBe(false);
  });

  it('AC-009: safeEqual no lanza con longitudes distintas', () => {
    expect(() => safeEqual('a', 'una-cadena-mucho-mas-larga')).not.toThrow();
    expect(safeEqual(SECRET, SECRET)).toBe(true);
    expect(safeEqual(SECRET, 'otro')).toBe(false);
  });
});
