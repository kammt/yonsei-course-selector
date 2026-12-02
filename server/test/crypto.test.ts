import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AES_PASSPHRASE,
  MENU_ID,
  PGM_ID,
  TOKEN_SECRET,
  aesDecrypt,
  aesEncrypt,
  encodeMenuId,
  encodePgmId,
  encryptValue,
  hash31,
  makeToken,
} from '../src/yonsei/crypto.ts';

describe('_menuId / _pgmId', () => {
  it('match the values recorded in docs/yonsei-api.md', () => {
    expect(MENU_ID).toBe('MTA5MzM2MTI3MjkzMTI2NzYwMDA=');
    expect(PGM_ID).toBe('NDE0MDA4NTU1NjY=');
  });

  it('follow the documented formulas', () => {
    expect(atob(encodeMenuId('M105675'))).toBe(String(((105675 * 3 + 46) * 7) ** 3 + 78));
    expect(atob(encodePgmId('P004512'))).toBe(String(((4512 * 5 + 48) * 9) ** 2 + 782));
  });
});

describe('AES field encryption', () => {
  it('produces an OpenSSL "Salted__" payload that decrypts with the passphrase', () => {
    const encrypted = aesEncrypt('hello world');
    const raw = Buffer.from(encrypted, 'base64');
    expect(raw.subarray(0, 8).toString('latin1')).toBe('Salted__');
    expect((raw.length - 16) % 16).toBe(0);
    expect(aesDecrypt(encrypted, AES_PASSPHRASE)).toBe('hello world');
  });

  it('uses a random salt', () => {
    expect(aesEncrypt('same')).not.toBe(aesEncrypt('same'));
  });

  it('matches an independent EVP_BytesToKey (MD5) + AES-256-CBC implementation', () => {
    const salt = Buffer.from('0102030405060708', 'hex');
    const encrypted = Buffer.from(aesEncrypt('2026', AES_PASSPHRASE, salt), 'base64');
    const pass = Buffer.from(AES_PASSPHRASE);
    const d1 = crypto.createHash('md5').update(Buffer.concat([pass, salt])).digest();
    const d2 = crypto.createHash('md5').update(Buffer.concat([d1, pass, salt])).digest();
    const d3 = crypto.createHash('md5').update(Buffer.concat([d2, pass, salt])).digest();
    const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.concat([d1, d2]), d3);
    const plain = Buffer.concat([decipher.update(encrypted.subarray(16)), decipher.final()]).toString('utf8');
    expect(plain).toBe('2026');
    expect(encrypted.subarray(8, 16)).toEqual(salt);
  });

  it('wraps the value as "<curr>^[this]^<value>^[this]^<curr + 300000>"', () => {
    const curr = 1_796_000_000_123;
    const plain = aesDecrypt(encryptValue('s3', curr));
    expect(plain).toBe(`${curr}^[this]^s3^[this]^${curr + 300_000}`);
    const [start, value, end] = plain.split('^[this]^');
    expect(Number(end) - Number(start)).toBe(300_000);
    expect(value).toBe('s3');
  });

  it('round-trips non-ASCII values', () => {
    expect(aesDecrypt(encryptValue('경제학 %*', 1))).toBe('1^[this]^경제학 %*^[this]^300001');
  });

  it('leaves empty values empty', () => {
    expect(encryptValue('', 123)).toBe('');
  });

  it('rejects a wrong passphrase', () => {
    expect(() => aesDecrypt(aesEncrypt('secret'), 'not-the-passphrase')).toThrow();
  });
});

describe('xSlessyToken', () => {
  it('is base64 of "secret|nonce|hash31(secret + nonce) % 1e8"', () => {
    const decoded = atob(makeToken());
    // the secret itself contains no "|" so the last two parts are unambiguous
    const parts = decoded.split('|');
    expect(parts).toHaveLength(3);
    const [secret, nonce, checksum] = parts as [string, string, string];
    expect(secret).toBe(')Tn%Gu!SLQKWrR@');
    expect(secret).toBe(TOKEN_SECRET);
    expect(nonce).toMatch(/^[0-9a-f]{16}$/);
    expect(checksum).toBe(String(hash31(secret + nonce) % 100_000_000));
  });

  it('is deterministic for a given nonce and random otherwise', () => {
    expect(makeToken('0123456789abcdef')).toBe(makeToken('0123456789abcdef'));
    expect(makeToken()).not.toBe(makeToken());
  });

  it('hash31 matches the page algorithm (unsigned 32-bit, multiplier 31)', () => {
    const reference = (s: string) => {
      let h = 0;
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
      return h;
    };
    expect(hash31('')).toBe(0);
    expect(hash31('a')).toBe(97);
    expect(hash31('ab')).toBe(97 * 31 + 98);
    const long = TOKEN_SECRET + 'ffffffffffffffff';
    expect(hash31(long)).toBe(reference(long));
    expect(hash31(long)).toBeLessThan(2 ** 32);
  });
});
