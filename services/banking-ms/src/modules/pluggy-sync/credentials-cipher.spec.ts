import { randomBytes } from 'node:crypto';
import { CredentialsCipher } from './credentials-cipher';

const KEY = randomBytes(32).toString('base64');

describe('CredentialsCipher', () => {
  it('roundtrips a secret', () => {
    const cipher = new CredentialsCipher(KEY);
    const encrypted = cipher.encrypt('super-secret-value');
    expect(cipher.decrypt(encrypted)).toBe('super-secret-value');
    expect(encrypted.keyVersion).toBe(1);
    expect(encrypted.iv).toHaveLength(12);
    expect(encrypted.tag).toHaveLength(16);
  });

  it('uses a fresh IV (and ciphertext) on every encryption', () => {
    const cipher = new CredentialsCipher(KEY);
    const a = cipher.encrypt('same');
    const b = cipher.encrypt('same');
    expect(a.iv.equals(b.iv)).toBe(false);
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false);
  });

  it('throws when the auth tag was tampered with', () => {
    const cipher = new CredentialsCipher(KEY);
    const encrypted = cipher.encrypt('secret');
    const tag = Buffer.from(encrypted.tag);
    tag[0] = tag[0]! ^ 0xff;
    expect(() => cipher.decrypt({ ...encrypted, tag })).toThrow();
  });

  it('throws when the ciphertext was tampered with', () => {
    const cipher = new CredentialsCipher(KEY);
    const encrypted = cipher.encrypt('secret');
    const ciphertext = Buffer.from(encrypted.ciphertext);
    ciphertext[0] = ciphertext[0]! ^ 0xff;
    expect(() => cipher.decrypt({ ...encrypted, ciphertext })).toThrow();
  });

  it('throws at construction when the key is missing or not 32 bytes', () => {
    expect(() => new CredentialsCipher(undefined)).toThrow(/PLUGGY_CREDENTIALS_KEY/);
    expect(() => new CredentialsCipher('')).toThrow(/PLUGGY_CREDENTIALS_KEY/);
    expect(() => new CredentialsCipher(randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
  });

  it('does not expose the plain text in toString or JSON of the result', () => {
    const cipher = new CredentialsCipher(KEY);
    const encrypted = cipher.encrypt('plain-text-secret');
    expect(String(encrypted)).not.toContain('plain-text-secret');
    expect(JSON.stringify(encrypted)).not.toContain('plain-text-secret');
    expect(encrypted.ciphertext.toString('utf8')).not.toContain('plain-text-secret');
  });
});
