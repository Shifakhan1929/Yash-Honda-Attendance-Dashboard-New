// Shared HTTP response + request helpers for every API handler.
// (These used to live in supabase.js, which was a misnomer: almost every endpoint
// imported only these helpers from it.)

const DEFAULT_ERROR_CODES = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_SERVER_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT'
};

const DEFAULT_ERROR_MESSAGES = {
  400: 'Invalid request data. Please check your inputs.',
  401: 'Authentication required or session expired. Please sign in again.',
  403: 'You do not have permission to perform this action.',
  404: 'The requested record was not found.',
  405: 'HTTP method not allowed.',
  409: 'This record already exists or conflicts with an existing entry.',
  429: 'Too many requests. Please wait a moment and try again.',
  500: 'Something went wrong on the server. Please try again.',
  502: 'Backend gateway error. Please try again shortly.',
  503: 'Database or service is temporarily unavailable. Please try again.',
  504: 'The server request timed out. Please try again.'
};

function sendJson(res, statusCode, payload) {
  let normalized = payload;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const isError = statusCode >= 400 || payload.ok === false || payload.success === false;
    if (isError) {
      const msg = payload.message || payload.error || DEFAULT_ERROR_MESSAGES[statusCode] || 'Request failed.';
      normalized = {
        ...payload,
        ok: false,
        success: false,
        error: payload.error || msg,
        message: msg,
        code: payload.code || DEFAULT_ERROR_CODES[statusCode] || 'REQUEST_FAILED'
      };
    } else {
      normalized = {
        ...payload,
        ok: payload.ok !== undefined ? payload.ok : true,
        success: true
      };
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(normalized));
}

function sendSuccess(res, statusCode = 200, message = 'Operation completed successfully.', data = {}) {
  return sendJson(res, statusCode, {
    ok: true,
    success: true,
    message,
    data,
    ...(data && typeof data === 'object' && !Array.isArray(data) ? data : {})
  });
}

function sendError(res, statusCode = 500, message, code) {
  const safeMsg = message || DEFAULT_ERROR_MESSAGES[statusCode] || 'Something went wrong. Please try again.';
  return sendJson(res, statusCode, {
    ok: false,
    success: false,
    error: safeMsg,
    message: safeMsg,
    code: code || DEFAULT_ERROR_CODES[statusCode] || 'INTERNAL_SERVER_ERROR'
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
    yashhonda: 'Yash Honda'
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
  sendJson,
  sendSuccess,
  sendError,
  parseRequestBody,
  getOrgLabel,
  computeStatsFromDays
};
