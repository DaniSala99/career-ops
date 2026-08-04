import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { config } from '../../config.mjs';

// AES-256-GCM at rest for bring-your-own LLM API keys (D7.2/D10,
// server/DECISIONS.md) — node:crypto, no new dependency. Format:
// `${ivHex}:${authTagHex}:${ciphertextHex}`, one string column
// (llm_credentials.encryptedApiKey), never the plaintext key logged or
// echoed back to the client (see modules/settings routes — GET only ever
// returns hasApiKey: boolean).
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // recommended for GCM

export class EncryptionKeyMissingError extends Error {
  constructor() {
    super('CREDENTIALS_ENCRYPTION_KEY is not set — required to save bring-your-own LLM credentials, see server/.env.example');
    this.name = 'EncryptionKeyMissingError';
  }
}

function getKeyBuffer() {
  if (!config.llm.credentialsEncryptionKey) throw new EncryptionKeyMissingError();
  return Buffer.from(config.llm.credentialsEncryptionKey, 'hex');
}

export function encrypt(plaintext) {
  const key = getKeyBuffer();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`;
}

export function decrypt(stored) {
  const key = getKeyBuffer();
  const [ivHex, authTagHex, ciphertextHex] = stored.split(':');
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(ciphertextHex, 'hex')), decipher.final()]);
  return plaintext.toString('utf8');
}
