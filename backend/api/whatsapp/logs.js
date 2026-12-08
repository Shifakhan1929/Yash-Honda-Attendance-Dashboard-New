const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  authorizeWhatsAppRequest,
  clearDispatchLogs
} = require('../_lib/whatsapp-bridge');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method !== 'DELETE') {
    res.setHeader('Allow', 'DELETE, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. DELETE is required.' });
  }

  const url = new URL(req.url || '/', 'http://localhost');
  const body = await parseRequestBody(req).catch(() => ({}));
  const auth = await authorizeWhatsAppRequest(req, res, {
    requireEdit: true,
    requestedOrgKey: (body && body.orgKey) || url.searchParams.get('orgKey')
  });
  if (!auth) return;

  try {
    await clearDispatchLogs(auth.orgKey);
    return sendJson(res, 200, { ok: true, message: 'WhatsApp dispatch log cleared.' });
  } catch (err) {
    console.error('[api/whatsapp/logs DELETE] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: 'Failed to clear WhatsApp dispatch log.' });
  }
};
