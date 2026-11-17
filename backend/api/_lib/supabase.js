// Server-side Supabase REST client (uses Node built-in fetch; zero runtime bundle overhead)

function getSupabaseConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).trim().replace(/\/+$/, '');
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  return {
    configured: Boolean(url && key),
    url,
    key
  };
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function sbRequest(path, { method = 'GET', body = null, headers = {}, query = '' } = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    const err = new Error('Supabase environment variables (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) are not configured.');
    err.code = 'DB_NOT_CONFIGURED';
    throw err;
  }

  const qs = query ? (path.includes('?') ? '&' : '?') + query.replace(/^\?/, '') : '';
  const target = `${cfg.url}/rest/v1/${path.replace(/^\/+/, '')}${qs}`;

  const reqHeaders = {
    apikey: cfg.key,
    Authorization: `Bearer ${cfg.key}`,
    'Content-Type': 'application/json',
    ...headers
  };

  const resp = await fetch(target, {
    method,
    headers: reqHeaders,
    body: body !== null ? JSON.stringify(body) : undefined
  });

  const text = await resp.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }

  if (!resp.ok) {
    const err = new Error((data && (data.message || data.hint || data.error)) || `Supabase error (${resp.status})`);
    err.status = resp.status;
    err.details = data;
    throw err;
  }
  return data;
}

async function sbSelect(table, query = '') {
  return sbRequest(table, { method: 'GET', query });
}

async function sbUpsert(table, rows, onConflict) {
  if (!rows || (Array.isArray(rows) && rows.length === 0)) return [];
  const query = onConflict ? `on_conflict=${encodeURIComponent(onConflict)}` : '';
  return sbRequest(table, {
    method: 'POST',
    query,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: rows
  });
}

async function sbInsert(table, rows) {
  if (!rows || (Array.isArray(rows) && rows.length === 0)) return [];
  return sbRequest(table, {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: rows
  });
}

async function sbUpdate(table, query, patch) {
  return sbRequest(table, {
    method: 'PATCH',
    query,
    headers: { Prefer: 'return=representation' },
    body: patch
  });
}

function parseRequestBody(req) {
  if (req && req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      return Promise.resolve(req.body.trim() ? JSON.parse(req.body) : {});
    }
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}

function getOrgLabel(orgKey) {
  const labels = {
    yashhonda: 'Yash Honda',
    hairport: 'Hairport',
    investment: 'Investment Ventures'
  };
  return labels[orgKey] || orgKey;
}

function computeStatsFromDays(days = {}) {
  const stats = { P: 0, A: 0, HD: 0, WO: 0, H: 0, L: 0 };
  for (const val of Object.values(days || {})) {
    const code = String(val || '').trim().toUpperCase();
    if (code === 'P' || code === 'A' || code === 'HD' || code === 'WO' || code === 'H' || code === 'L') {
      stats[code]++;
    }
  }
  return stats;
}

module.exports = {
  getSupabaseConfig,
  sendJson,
  parseRequestBody,
  getOrgLabel,
  computeStatsFromDays,
  sbRequest,
  sbSelect,
  sbUpsert,
  sbInsert,
  sbUpdate
};
