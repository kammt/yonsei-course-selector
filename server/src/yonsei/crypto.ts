/**
 * Request obfuscation used by Yonsei's eXBuilder6 page (see docs/yonsei-api.md).
 * Ported from docs/yonsei-api-samples/reference-client.mjs.
 */
import crypto from 'node:crypto';

export const AES_PASSPHRASE = 'vdqc6ukwc09hlwwsxxhisuwagfr0u2';
export const FIELD_SEPARATOR = '^[this]^';
/** How long an encrypted value stays valid, as sent by the page (300 s). */
export const ENCRYPT_VALIDITY_MS = 300_000;
export const TOKEN_SECRET = ')Tn%Gu!SLQKWrR@';

/** `_menuId` obfuscation: ((n*3+46)*7)^3 + 78, base64 of the decimal string. */
export function encodeMenuId(menuId: string): string {
  let n = Number(menuId.replace('M', ''));
  n = n * 3;
  n += 46;
  n *= 7;
  n = n * n * n;
  n += 78;
  return btoa(String(n));
}

/** `_pgmId` obfuscation: ((n*5+48)*9)^2 + 782, base64 of the decimal string. */
export function encodePgmId(pgmId: string): string {
  let n = Number(pgmId.replace('P', ''));
  n *= 5;
  n += 48;
  n *= 9;
  n = n * n;
  n += 782;
  return btoa(String(n));
}

export const MENU_ID = encodeMenuId('M105675');
export const PGM_ID = encodePgmId('P004512');

/** OpenSSL EVP_BytesToKey with MD5, as used by CryptoJS passphrase mode. */
function deriveKeyIv(passphrase: string, salt: Buffer): { key: Buffer; iv: Buffer } {
  let derived: Buffer = Buffer.alloc(0);
  let prev: Buffer = Buffer.alloc(0);
  while (derived.length < 48) {
    prev = crypto
      .createHash('md5')
      .update(Buffer.concat([prev, Buffer.from(passphrase, 'utf8'), salt]))
      .digest();
    derived = Buffer.concat([derived, prev]);
  }
  return { key: derived.subarray(0, 32), iv: derived.subarray(32, 48) };
}

/** CryptoJS.AES.encrypt(plain, passphrase).toString() equivalent. */
export function aesEncrypt(plain: string, passphrase: string = AES_PASSPHRASE, salt: Buffer = crypto.randomBytes(8)): string {
  const { key, iv } = deriveKeyIv(passphrase, salt);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([Buffer.from('Salted__'), salt, cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
}

/** Inverse of {@link aesEncrypt}; used by the tests. */
export function aesDecrypt(encoded: string, passphrase: string = AES_PASSPHRASE): string {
  const raw = Buffer.from(encoded, 'base64');
  if (raw.subarray(0, 8).toString('latin1') !== 'Salted__') throw new Error('Not an OpenSSL salted payload');
  const salt = raw.subarray(8, 16);
  const { key, iv } = deriveKeyIv(passphrase, salt);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
}

/** Plaintext the server expects inside an encrypted field. */
export function fieldPlaintext(value: string, serverTimeMs: number, validityMs: number = ENCRYPT_VALIDITY_MS): string {
  return `${serverTimeMs}${FIELD_SEPARATOR}${value}${FIELD_SEPARATOR}${serverTimeMs + validityMs}`;
}

/** Encrypts one request value. Empty values stay empty. */
export function encryptValue(value: string, serverTimeMs: number): string {
  if (value === '') return '';
  return aesEncrypt(fieldPlaintext(value, serverTimeMs));
}

export function hash31(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (h * 31 + input.charCodeAt(i)) >>> 0;
  return h;
}

export function randomNonce(): string {
  return crypto.randomBytes(8).toString('hex');
}

/** `xSlessyToken`: base64 of `secret|nonce|hash31(secret+nonce) % 1e8`. */
export function makeToken(nonce: string = randomNonce()): string {
  return btoa(`${TOKEN_SECRET}|${nonce}|${hash31(TOKEN_SECRET + nonce) % 100_000_000}`);
}
