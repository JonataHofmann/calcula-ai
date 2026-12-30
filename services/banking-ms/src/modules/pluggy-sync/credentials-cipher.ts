import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface EncryptedSecret {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
  keyVersion: number;
}

const CURRENT_KEY_VERSION = 1;
const IV_BYTES = 12;
const KEY_BYTES = 32;

/**
 * AES-256-GCM over the user's Pluggy Client Secret (R2). The key comes from
 * PLUGGY_CREDENTIALS_KEY (base64, 32 bytes) and never leaves this process.
 * Results are plain Buffers: no field holds the clear text.
 */
export class CredentialsCipher {
  private readonly key: Buffer;

  constructor(base64Key: string | undefined) {
    if (!base64Key) {
      throw new Error('PLUGGY_CREDENTIALS_KEY is required to encrypt Pluggy credentials');
    }
    const key = Buffer.from(base64Key, 'base64');
    if (key.length !== KEY_BYTES) {
      throw new Error(`PLUGGY_CREDENTIALS_KEY must decode to ${KEY_BYTES} bytes (got ${key.length})`);
    }
    this.key = key;
  }

  encrypt(plainText: string): EncryptedSecret {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    return { ciphertext, iv, tag: cipher.getAuthTag(), keyVersion: CURRENT_KEY_VERSION };
  }

  decrypt(secret: EncryptedSecret): string {
    const decipher = createDecipheriv('aes-256-gcm', this.key, secret.iv);
    decipher.setAuthTag(secret.tag);
    return Buffer.concat([decipher.update(secret.ciphertext), decipher.final()]).toString('utf8');
  }
}
