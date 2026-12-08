const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  authorizeWhatsAppRequest,
  getBridgeConfig,
  callBridge
} = require('../_lib/whatsapp-bridge');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  const cfg = getBridgeConfig();

  try {
    if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://localhost');
      const auth = await authorizeWhatsAppRequest(req, res, {
        requireEdit: false,
        requestedOrgKey: url.searchParams.get('orgKey')
      });
      if (!auth) return;

      if (!cfg.configured) {
        return sendJson(res, 400, {
          ok: false,
          configured: false,
          error: 'WA_BRIDGE_URL is not configured yet. Deploy whatsapp-bridge on Render and configure WA_BRIDGE_URL.'
        });
      }

      const data = await callBridge('/session/qr', { method: 'GET', timeoutMs: 20000 });
      return sendJson(res, 200, { ok: true, configured: true, ...data });
    }

    if (req.method === 'POST') {
      const body = await parseRequestBody(req).catch(() => ({}));
      const auth = await authorizeWhatsAppRequest(req, res, {
        requireEdit: true,
        requestedOrgKey: body && body.orgKey
      });
      if (!auth) return;

      if (!cfg.configured) {
        return sendJson(res, 400, {
          ok: false,
          configured: false,
          error: 'WA_BRIDGE_URL is not configured yet.'
        });
      }

      const action = String((body && body.action) || 'start').trim().toLowerCase();
      if (action === 'logout') {
        const data = await callBridge('/session/logout', { method: 'POST', body: {}, timeoutMs: 15000 });
        return sendJson(res, 200, { ok: true, ...data });
      }

      const data = await callBridge('/session/start', { method: 'POST', body: {}, timeoutMs: 15000 });
      return sendJson(res, 200, { ok: true, ...data });
    }

    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  } catch (err) {
    return sendJson(res, err.status || 500, {
      ok: false,
      error: err.message || 'Failed to manage WhatsApp QR session.'
    });
  }
};
