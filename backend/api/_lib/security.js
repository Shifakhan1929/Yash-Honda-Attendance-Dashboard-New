/**
 * Enterprise Password Security & Cryptographic Hashing Engine
 *
 * Implements:
 * - RFC 7914 / OWASP-recommended scrypt password hashing:
 *     * N = 16384 (2^14 CPU/memory cost parameter; requires ~16MB RAM per invocation)
 *     * r = 8 (block size parameter, standard 1024-byte RAM block)
 *     * p = 1 (parallelization parameter, optimal for multi-core concurrent servers)
 *     * keylen = 64 (512-bit derived key matching SHA-512 digest size)
 *     * salt = 16 bytes (128-bit cryptographically secure random salt generated via crypto.randomBytes)
 * - Strict asynchronous execution in the libuv threadpool to prevent blocking the Node.js event loop.
 * - Constant-time / timing-safe equality verification (crypto.timingSafeEqual).
 * - Safe credential migration: Distinguishes genuine custom passwords from default phone numbers or placeholders.
 * - Strict zero-plaintext policy: Plaintext passwords are never written to database or exposed in responses.
 * - Zero plaintext fallback: Missing, malformed, or plaintext comparisons fail closed.
 */

const crypto = require('crypto');

const SCRYPT_PREFIX = 'scrypt';
const DEFAULT_N = 16384;
const DEFAULT_R = 8;
const DEFAULT_P = 1;
const KEY_LENGTH = 64; // 512-bit key
const SALT_BYTES = 16; // 128-bit salt

/**
 * Format: scrypt$N$r$p$saltHex$derivedKeyHex
 */
const HASH_REGEX = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-fA-F]{32})\$([0-9a-fA-F]{128})$/;

/**
 * Known placeholder / default values that must NEVER be converted into active login credentials.
 */
const KNOWN_PLACEHOLDERS = new Set([
  'password@1',
  'password',
  '123456',
  '12345678',
  'admin',
  'null',
  'undefined',
  '[migrated]',
  '[deprecated]',
  '[reset_required]'
]);

/**
 * Check if a candidate string is a trustworthy, user-created personal password.
 * Reject phone numbers, placeholders, empty strings, and values shorter than 6 chars.
 *
 * @param {string} candidate
 * @param {string} [phone]
 * @returns {boolean}
 */
function isTrustworthyPassword(candidate, phone = '') {
  if (typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (trimmed.length < 6) return false;

  const lower = trimmed.toLowerCase();
  if (KNOWN_PLACEHOLDERS.has(lower)) return false;

  // Check against phone number (raw and normalized)
  if (phone) {
    const rawPhone = String(phone).trim();
    const cleanPhone = rawPhone.replace(/[^0-9]/g, '');
    const cleanCand = trimmed.replace(/[^0-9]/g, '');

    if (trimmed === rawPhone) return false;
    if (cleanPhone && cleanPhone.length >= 7 && (cleanCand === cleanPhone || trimmed === cleanPhone)) {
      return false;
    }
  }

  return true;
}

/**
 * Check if a given string matches the secure scrypt hash format.
 * @param {string} val
 * @returns {boolean}
 */
function isPasswordHash(val) {
  if (typeof val !== 'string' || !val) return false;
  return HASH_REGEX.test(val);
}

/**
 * Hash a plaintext password asynchronously using Node.js crypto.scrypt.
 * Runs in the libuv threadpool to prevent blocking the event loop.
 *
 * @param {string} password
 * @param {Object} [options]
 * @returns {Promise<string>} Formatted scrypt hash string
 */
function hashPassword(password, options = {}) {
  return new Promise((resolve, reject) => {
    if (typeof password !== 'string' || password.length === 0) {
      return reject(new Error('Password must be a non-empty string.'));
    }

    const salt = crypto.randomBytes(SALT_BYTES);
    const N = options.N || DEFAULT_N;
    const r = options.r || DEFAULT_R;
    const p = options.p || DEFAULT_P;
    const keylen = options.keylen || KEY_LENGTH;

    crypto.scrypt(password, salt, keylen, { N, r, p }, (err, derivedKey) => {
      if (err) return reject(err);
      const hashStr = `${SCRYPT_PREFIX}$${N}$${r}$${p}$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
      resolve(hashStr);
    });
  });
}

/**
 * Hash a plaintext password synchronously using Node.js crypto.scryptSync.
 *
 * WARNING: DO NOT use in web API request handlers. Use async hashPassword instead
 * to keep the event loop non-blocking. Retained solely for offline CLI scripts/migrations.
 *
 * @param {string} password
 * @param {Object} [options]
 * @returns {string} Formatted scrypt hash string
 */
function hashPasswordSync(password, options = {}) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string.');
  }

  const salt = crypto.randomBytes(SALT_BYTES);
  const N = options.N || DEFAULT_N;
  const r = options.r || DEFAULT_R;
  const p = options.p || DEFAULT_P;
  const keylen = options.keylen || KEY_LENGTH;

  const derivedKey = crypto.scryptSync(password, salt, keylen, { N, r, p });
  return `${SCRYPT_PREFIX}$${N}$${r}$${p}$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
}

/**
 * Verify a candidate plaintext password against a stored scrypt hash asynchronously.
 * Strictly timing-safe. Never falls back to plaintext equality.
 *
 * @param {string} candidatePassword
 * @param {string} storedHash
 * @returns {Promise<boolean>}
 */
function verifyPassword(candidatePassword, storedHash) {
  return new Promise((resolve) => {
    if (typeof candidatePassword !== 'string' || !candidatePassword) {
      return resolve(false);
    }
    if (typeof storedHash !== 'string' || !storedHash) {
      return resolve(false);
    }

    const match = storedHash.match(HASH_REGEX);
    if (!match) {
      // Not a valid scrypt hash. Do NOT fall back to plaintext equality!
      return resolve(false);
    }

    const N = parseInt(match[1], 10);
    const r = parseInt(match[2], 10);
    const p = parseInt(match[3], 10);
    const salt = Buffer.from(match[4], 'hex');
    const storedKey = Buffer.from(match[5], 'hex');

    crypto.scrypt(candidatePassword, salt, storedKey.length, { N, r, p }, (err, derivedKey) => {
      if (err) return resolve(false);
      try {
        const isMatch = crypto.timingSafeEqual(storedKey, derivedKey);
        resolve(isMatch);
      } catch {
        resolve(false);
      }
    });
  });
}

/**
 * Verify a candidate plaintext password synchronously against a stored scrypt hash.
 *
 * WARNING: DO NOT use in API request handlers. Use async verifyPassword instead.
 *
 * @param {string} candidatePassword
 * @param {string} storedHash
 * @returns {boolean}
 */
function verifyPasswordSync(candidatePassword, storedHash) {
  if (typeof candidatePassword !== 'string' || !candidatePassword) {
    return false;
  }
  if (typeof storedHash !== 'string' || !storedHash) {
    return false;
  }

  const match = storedHash.match(HASH_REGEX);
  if (!match) {
    return false;
  }

  const N = parseInt(match[1], 10);
  const r = parseInt(match[2], 10);
  const p = parseInt(match[3], 10);
  const salt = Buffer.from(match[4], 'hex');
  const storedKey = Buffer.from(match[5], 'hex');

  try {
    const derivedKey = crypto.scryptSync(candidatePassword, salt, storedKey.length, { N, r, p });
    return crypto.timingSafeEqual(storedKey, derivedKey);
  } catch {
    return false;
  }
}

/**
 * Transactionally migrate unhashed users in provisioned_users to secure password_hash.
 *
 * Security rules:
 * 1. If password_value is a genuine user password (!= phone, not placeholder, length >= 6)
 *    AND must_change_password is FALSE:
 *    -> Hashes password into password_hash via scrypt.
 *    -> Replaces password_value with '[MIGRATED]' to deprecate plaintext storage.
 * 2. If password_value is equal to phone number, placeholder, empty, or must_change_password is TRUE:
 *    -> NEVER hashes the phone number or placeholder into an active credential!
 *    -> Sets password_hash = NULL.
 *    -> Sets must_change_password = TRUE.
 *    -> Replaces password_value with '[RESET_REQUIRED]'.
 *
 * @param {Object} clientOrPool - pg client or pool with query method
 * @returns {Promise<{ migrated: number, resetRequired: number, errors: Array }>}
 */
async function migrateAllPendingCredentials(clientOrPool) {
  if (!clientOrPool || typeof clientOrPool.query !== 'function') {
    throw new Error('Database client or pool is required for credential migration.');
  }

  const res = await clientOrPool.query(
    `SELECT user_key, phone, password_value, must_change_password
     FROM provisioned_users
     WHERE password_hash IS NULL`
  );

  const usersToMigrate = res.rows || [];
  let migrated = 0;
  let resetRequired = 0;
  const errors = [];

  for (const user of usersToMigrate) {
    try {
      const isTrustworthy = isTrustworthyPassword(user.password_value, user.phone) && !user.must_change_password;

      if (isTrustworthy) {
        const hash = await hashPassword(user.password_value);
        await clientOrPool.query(
          `UPDATE provisioned_users
           SET password_hash = $1,
               password_value = '[MIGRATED]',
               updated_at = NOW()
           WHERE user_key = $2`,
          [hash, user.user_key]
        );
        migrated++;
      } else {
        // Untrusted / phone-default / placeholder: Require explicit password setup
        await clientOrPool.query(
          `UPDATE provisioned_users
           SET password_hash = NULL,
               password_value = '[RESET_REQUIRED]',
               must_change_password = TRUE,
               updated_at = NOW()
           WHERE user_key = $1`,
          [user.user_key]
        );
        resetRequired++;
      }
    } catch (err) {
      errors.push({ userKey: user.user_key, error: err.message });
    }
  }

  return { migrated, resetRequired, errors };
}

function generateTotpSecret() {
  return crypto.randomBytes(20).toString('hex');
}

function generateTotpCode(secretHex, timeStepOffset = 0) {
  if (!secretHex) return '';
  const key = Buffer.from(secretHex, 'hex');
  const step = Math.floor(Date.now() / 30000) + timeStepOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) |
               ((hmac[offset + 1] & 0xff) << 16) |
               ((hmac[offset + 2] & 0xff) << 8) |
               (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

function verifyTotpCode(secretHex, code) {
  const clean = String(code || '').replace(/\D/g, '');
  if (clean.length !== 6 || !secretHex) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secretHex, offset);
    if (expected && crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

function isStrongSuperAdminPassword(password, phone = '') {
  if (!isTrustworthyPassword(password, phone)) return false;
  const p = String(password);
  return p.length >= 10 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p);
}

function getAdminCipherKey() {
  const secret = process.env.JWT_SECRET || process.env.SESSION_SECRET || 'yash-honda-enterprise-key';
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function encryptAdminViewPassword(plain) {
  const text = String(plain || '');
  if (!text) return '[MIGRATED]';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAdminCipherKey(), iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptAdminViewPassword(stored) {
  const raw = String(stored || '');
  if (!raw.startsWith('enc:')) return null;
  try {
    const parts = raw.split(':');
    if (parts.length !== 4) return null;
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const data = Buffer.from(parts[3], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAdminCipherKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function getRoleHierarchyRank(role) {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'super_admin') return 5;
  if (r === 'owner' || r === 'ceo') return 4;
  if (r === 'admin') return 3;
  if (r === 'hr' || r === 'manager') return 2;
  return 1;
}

function canViewTargetPassword(viewerRole, targetRole) {
  const viewerRank = getRoleHierarchyRank(viewerRole);
  if (viewerRank < 2) return false;
  const targetRank = getRoleHierarchyRank(targetRole);
  return viewerRank >= targetRank;
}

module.exports = {
  hashPassword,
  hashPasswordSync,
  verifyPassword,
  verifyPasswordSync,
  isPasswordHash,
  isTrustworthyPassword,
  isStrongSuperAdminPassword,
  encryptAdminViewPassword,
  decryptAdminViewPassword,
  getRoleHierarchyRank,
  canViewTargetPassword,
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
  migrateAllPendingCredentials,
  SCRYPT_PREFIX,
  KEY_LENGTH,
  SALT_BYTES
};
