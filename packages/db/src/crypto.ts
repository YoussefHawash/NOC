import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

/**
 * Accepts a 32-byte key as hex or base64. Anything else is rejected loudly —
 * a silently weak key is worse than a crash.
 */
export function parseEncryptionKey(raw: string | undefined): Buffer {
  if (!raw) {
    // Development fallback. `assertProductionSafety()` blocks this in production.
    return crypto.createHash('sha256').update('noc-portal-insecure-dev-key').digest();
  }
  const candidates = [
    /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : null,
    Buffer.from(raw, 'base64'),
  ];

  const key = candidates.find((b) => b !== null && b.length === 32);
  if (!key) {
    throw new Error(
      'SETTINGS_ENCRYPTION_KEY must be 32 bytes, hex or base64 encoded. ' +
        'Generate one with: openssl rand -hex 32',
    );
  }
  return key;
}

export function isEncrypted(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptSecret(value: string, key: Buffer): string {
  if (!isEncrypted(value)) return value;
  const [ivPart, tagPart, dataPart] = value.slice(PREFIX.length).split(':');
  if (!ivPart || !tagPart || !dataPart) throw new Error('Malformed encrypted value');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]).toString('utf8');
}
