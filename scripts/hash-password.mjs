#!/usr/bin/env node
/**
 * Hash a superadmin password for SUPERADMIN_PASSWORD_HASH.
 * Usage: node scripts/hash-password.mjs 'my password'
 */
import crypto from 'node:crypto';

const password = process.argv[2];
if (!password) {
  console.error("Usage: node scripts/hash-password.mjs 'your-password'");
  process.exit(1);
}

const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(password, salt, 64);
console.log(`SUPERADMIN_PASSWORD_HASH=scrypt:${salt.toString('hex')}:${hash.toString('hex')}`);
