const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  verifyBridgeSecret,
  getBridgeSession,
  saveBridgeSession
} = require('../_lib/whatsapp-bridge');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  if (!verifyBridgeSecret(req)) {
    return sendJson(res, 401, {
      ok: false,
      error: 'Unauthorized: invalid or missing WHATSAPP_BRIDGE_SECRET.'
    });
  }

  try {
    if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://localhost');
      const sessionKey = (url.searchParams.get('sessionKey') || 'default').trim();
      const session = await getBridgeSession(sessionKey);
      return sendJson(res, 200, { ok: true, ...session });
    }

    if (req.method === 'POST') {
      const body = await parseRequestBody(req);
      const result = await saveBridgeSession({
        sessionKey: body.sessionKey || 'default',
        authFiles: body.authFiles,
        queueState: body.queueState,
        status: body.status,
        connectedPhone: body.connectedPhone,
        clearAuth: Boolean(body.clearAuth),
        deliveryUpdate: body.deliveryUpdate || null
      });
      return sendJson(res, 200, result);
    }

    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  } catch (err) {
    console.error('[api/whatsapp/session-sync] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: 'Failed to sync WhatsApp bridge session.' });
  }
};
