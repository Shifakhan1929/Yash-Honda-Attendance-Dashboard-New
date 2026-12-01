// Reusable native PostgreSQL connection pool and health verification service
// Uses node-postgres (pg) with connection pooling and credential sanitization

const { Pool } = require('pg');
const { URL } = require('url');

// Determine database mode explicitly.
// PostgreSQL is the only supported backend: 'postgres' when a connection string is
// configured, otherwise 'mock' (no persistence).
function getDatabaseMode() {
  const explicit = String(process.env.DB_MODE || '').trim().toLowerCase();
  if (explicit === 'mock') return 'mock';
  if (explicit === 'postgres') return 'postgres';

  // No explicit mode: a connection string is the only remaining signal.
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return 'postgres';
  }
  return 'mock';
}

function maskDatabaseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl);
    const auth = (parsed.username || parsed.password) ? '***:***@' : '';
    return `${parsed.protocol}//${auth}${parsed.hostname}${parsed.port ? ':' + parsed.port : ''}${parsed.pathname}`;
  } catch {
    return 'postgresql://***:***@<masked>';
  }
}

function getSanitizedDbInfo() {
  const mode = getDatabaseMode();
  const rawUrl = (process.env.DATABASE_URL || '').trim();
  if (!rawUrl) {
    return {
      mode,
      configured: false,
      maskedUrl: null,
      host: null,
      database: null,
      port: null
    };
  }
  try {
    const parsed = new URL(rawUrl);
    return {
      mode,
      configured: true,
      maskedUrl: maskDatabaseUrl(rawUrl),
      host: parsed.hostname,
      database: (parsed.pathname || '').replace(/^\/+/, '') || null,
      port: parsed.port ? Number(parsed.port) : 5432
    };
  } catch {
    return {
      mode,
      configured: true,
      maskedUrl: 'postgresql://***:***@<masked>',
      host: 'unknown',
      database: 'unknown',
      port: 5432
    };
  }
}

// Pool singleton instance
let poolInstance = null;

function getPool() {
  const mode = getDatabaseMode();
  if (mode !== 'postgres') {
    return null;
  }
  const connectionString = (process.env.DATABASE_URL || '').trim();
  if (!connectionString) {
    return null;
  }

  if (!poolInstance) {
    const isSslRequired = process.env.PG_SSL === 'true' || connectionString.includes('sslmode=require');
    const poolConfig = {
      connectionString,
      // Tuned for 1 GB RAM server: cap concurrent connections & reclaim idle sockets quickly
      max: Number(process.env.PG_POOL_MAX) || 10,
      min: Number(process.env.PG_POOL_MIN) || 1,
      idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS) || 15000,
      connectionTimeoutMillis: Number(process.env.PG_CONNECTION_TIMEOUT_MS) || 5000,
      statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 15000
    };

    if (isSslRequired) {
      poolConfig.ssl = { rejectUnauthorized: false };
    }

    poolInstance = new Pool(poolConfig);

    poolInstance.on('error', (err) => {
      // Log sanitized error without credentials
      console.error('[pg-pool] Unexpected error on idle PostgreSQL client:', err.message);
    });
  }
  return poolInstance;
}

// Reusable credential sanitization for error messages
function sanitizeError(err, durationMs) {
  if (!err) return new Error('Unknown database error');
  const rawUrl = process.env.DATABASE_URL || '';
  let sanitizedMsg = err.message || 'Database error';
  if (rawUrl) {
    try {
      const p = new URL(rawUrl);
      if (p.password) {
        const escaped = p.password.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        sanitizedMsg = sanitizedMsg.replace(new RegExp(escaped, 'g'), '***');
      }
    } catch {}
  }
  sanitizedMsg = sanitizedMsg.replace(/(postgres(?:ql)?:\/\/[^:\s]+:)([^@\s]+)(@)/gi, '$1***$3');
  const cleanErr = new Error(sanitizedMsg);
  cleanErr.code = err.code;
  if (err.statusCode) cleanErr.statusCode = err.statusCode;
  cleanErr.detail = err.detail;
  cleanErr.table = err.table;
  cleanErr.column = err.column;
  if (durationMs !== undefined) cleanErr.durationMs = durationMs;
  return cleanErr;
}

// Execute parameterized query safely
async function query(text, params = []) {
  const pool = getPool();
  if (!pool) {
    const err = new Error('DATABASE_NOT_CONFIGURED: PostgreSQL connection pool is not configured (DATABASE_URL is not set or DB_MODE is not postgres).');
    err.code = 'DATABASE_NOT_CONFIGURED';
    throw err;
  }
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    return res;
  } catch (err) {
    throw sanitizeError(err, Date.now() - start);
  }
}

// Execute query and return the first row or null
async function queryOne(text, params = []) {
  const res = await query(text, params);
  return (res.rows && res.rows[0]) ? res.rows[0] : null;
}

// Execute select query and return rows array
// Supports direct SQL ('SELECT * FROM ...') or table name with where object ('organizations', { org_key: 'yashhonda' })
async function select(queryOrTable, paramsOrWhere = [], options = {}) {
  const input = String(queryOrTable || '').trim();
  
  // Direct SQL query
  if (/^\s*(SELECT|WITH)\b/i.test(input) || input.includes(' ')) {
    const res = await query(input, Array.isArray(paramsOrWhere) ? paramsOrWhere : []);
    return (res.rows && Array.isArray(res.rows)) ? res.rows : [];
  }
  
  // Table name with optional where object
  const tableName = input;
  const whereObj = (paramsOrWhere && typeof paramsOrWhere === 'object' && !Array.isArray(paramsOrWhere)) ? paramsOrWhere : {};
  const keys = Object.keys(whereObj);
  const values = [];
  let sql = `SELECT * FROM ${tableName}`;
  
  if (keys.length > 0) {
    const clauses = keys.map((k, idx) => {
      values.push(whereObj[k]);
      return `${k} = $${idx + 1}`;
    });
    sql += ` WHERE ${clauses.join(' AND ')}`;
  }
  
  if (options && options.orderBy) {
    sql += ` ORDER BY ${options.orderBy}`;
  }
  if (options && options.limit) {
    sql += ` LIMIT ${Number(options.limit)}`;
  }
  
  const res = await query(sql, values);
  return (res.rows && Array.isArray(res.rows)) ? res.rows : [];
}

// Acquire a dedicated client for multi-statement operations
async function getClient() {
  const pool = getPool();
  if (!pool) {
    const err = new Error('DATABASE_NOT_CONFIGURED: PostgreSQL connection pool is not configured.');
    err.code = 'DATABASE_NOT_CONFIGURED';
    throw err;
  }
  const client = await pool.connect();
  return client;
}

// Execute a series of operations in a single database transaction
// Automatically handles BEGIN, COMMIT on success, ROLLBACK on failure, and client release
async function transaction(callback) {
  if (typeof callback !== 'function') {
    throw new Error('transaction requires a callback function: async (tx) => { ... }');
  }

  const client = await getClient();
  const start = Date.now();
  
  // Provide client and convenient scoped helpers that share this transaction client
  const tx = {
    client,
    query: async (text, params = []) => {
      try {
        return await client.query(text, params);
      } catch (err) {
        throw sanitizeError(err);
      }
    },
    queryOne: async (text, params = []) => {
      try {
        const res = await client.query(text, params);
        return (res.rows && res.rows[0]) ? res.rows[0] : null;
      } catch (err) {
        throw sanitizeError(err);
      }
    },
    select: async (queryOrTable, paramsOrWhere = [], options = {}) => {
      const input = String(queryOrTable || '').trim();
      let sql = input;
      let values = [];
      
      if (/^\s*(SELECT|WITH)\b/i.test(input) || input.includes(' ')) {
        values = Array.isArray(paramsOrWhere) ? paramsOrWhere : [];
      } else {
        const tableName = input;
        const whereObj = (paramsOrWhere && typeof paramsOrWhere === 'object' && !Array.isArray(paramsOrWhere)) ? paramsOrWhere : {};
        const keys = Object.keys(whereObj);
        sql = `SELECT * FROM ${tableName}`;
        if (keys.length > 0) {
          const clauses = keys.map((k, idx) => {
            values.push(whereObj[k]);
            return `${k} = $${idx + 1}`;
          });
          sql += ` WHERE ${clauses.join(' AND ')}`;
        }
        if (options && options.orderBy) sql += ` ORDER BY ${options.orderBy}`;
        if (options && options.limit) sql += ` LIMIT ${Number(options.limit)}`;
      }
      
      try {
        const res = await client.query(sql, values);
        return (res.rows && Array.isArray(res.rows)) ? res.rows : [];
      } catch (err) {
        throw sanitizeError(err);
      }
    }
  };

  try {
    await client.query('BEGIN');
    const result = await callback(tx);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rbErr) {
      console.error('[pg-tx] Error during transaction rollback:', sanitizeError(rbErr).message);
    }
    throw sanitizeError(err, Date.now() - start);
  } finally {
    client.release();
  }
}

// Safe database connectivity and health-check function
async function checkDbHealth() {
  const mode = getDatabaseMode();
  const info = getSanitizedDbInfo();

  if (mode !== 'postgres') {
    return {
      ok: true,
      configured: false,
      mode,
      message: `Running in '${mode}' mode. Set DATABASE_URL and DB_MODE=postgres to activate native PostgreSQL.`
    };
  }

  const pool = getPool();
  if (!pool) {
    return {
      ok: false,
      configured: false,
      mode: 'postgres',
      error: 'DATABASE_URL is missing or invalid.'
    };
  }

  const start = Date.now();
  try {
    const res = await pool.query('SELECT NOW() as server_time, version() as version;');
    const latencyMs = Date.now() - start;
    const serverTime = res.rows && res.rows[0] ? res.rows[0].server_time : null;
    const versionStr = res.rows && res.rows[0] ? res.rows[0].version : '';

    // Check if organizations table exists and count rows
    let orgCount = null;
    try {
      const orgRes = await pool.query('SELECT COUNT(*)::int as count FROM organizations;');
      orgCount = orgRes.rows && orgRes.rows[0] ? orgRes.rows[0].count : 0;
    } catch {
      // Table might not exist yet if schema has not been run
      orgCount = null;
    }

    return {
      ok: true,
      configured: true,
      mode: 'postgres',
      target: {
        host: info.host,
        database: info.database,
        port: info.port
      },
      latencyMs,
      serverTime,
      version: versionStr ? versionStr.split(' ')[0] + ' ' + (versionStr.split(' ')[1] || '') : 'PostgreSQL',
      organizationsCount: orgCount
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    // Sanitize any credential string
    let sanitizedError = err.message || 'Connection failed';
    const rawUrl = process.env.DATABASE_URL || '';
    if (rawUrl) {
      try {
        const p = new URL(rawUrl);
        if (p.password) sanitizedError = sanitizedError.replace(new RegExp(p.password, 'g'), '***');
      } catch {}
    }
    return {
      ok: false,
      configured: true,
      mode: 'postgres',
      target: {
        host: info.host,
        database: info.database,
        port: info.port
      },
      latencyMs,
      error: sanitizedError
    };
  }
}

// Graceful pool shutdown (for tests and clean teardown)
async function closePool() {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    await p.end();
  }
}

module.exports = {
  getDatabaseMode,
  getSanitizedDbInfo,
  maskDatabaseUrl,
  getPool,
  query,
  queryOne,
  select,
  transaction,
  getClient,
  checkDbHealth,
  closePool,
  sanitizeError
};
