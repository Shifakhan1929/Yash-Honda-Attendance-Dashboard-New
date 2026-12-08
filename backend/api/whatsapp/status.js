const { sendJson } = require('../_lib/http');
const {
  authorizeWhatsAppRequest,
  getBridgeConfig,
  callBridge,
  getWhatsAppConfig,
  listDispatchLogs,
  getQuotaSummary
} = require('../_lib/whatsapp-bridge');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  const url = new URL(req.url || '/', 'http://localhost');
  const auth = await authorizeWhatsAppRequest(req, res, {
    requireEdit: false,
    requestedOrgKey: url.searchParams.get('orgKey')
  });
  if (!auth) return;

  try {
    const cfg = getBridgeConfig();
    const [orgConfig, logs, quota] = await Promise.all([
      getWhatsAppConfig(auth.orgKey),
      listDispatchLogs(auth.orgKey, 50),
      getQuotaSummary(auth.orgKey)
    ]);

    if (!cfg.configured) {
      return sendJson(res, 200, {
        ok: true,
        configured: false,
        sessionStatus: 'NOT_CONFIGURED',
        connected: false,
        phone: null,
        qrAvailable: false,
        config: orgConfig,
        quota,
        logs,
        message: 'Set WA_BRIDGE_URL and WHATSAPP_BRIDGE_SECRET in backend environment variables to connect your Render WhatsApp Bridge.'
      });
    }

    try {
      const health = await callBridge('/health', { method: 'GET', timeoutMs: 8000 });
      return sendJson(res, 200, {
        ok: true,
        configured: true,
        engine: health.engine || 'Baileys',
        sessionStatus: health.sessionStatus || health.status || 'DISCONNECTED',
        connected: Boolean(health.connected || health.sessionStatus === 'WORKING'),
        phone: health.phone || null,
        qrAvailable: Boolean(health.qrAvailable),
        lastError: health.lastError || null,
        queueLength: Number(health.queueLength || 0),
        isProcessing: Boolean(health.isProcessing),
        sentTodayCount: Number(health.sentTodayCount ?? quota.dailyCount ?? 0),
        dailyMaxMessages: Number(health.dailyMaxMessages || orgConfig.dailyLimit || 50),
        minIntervalMs: Number(health.minIntervalMs ?? 15000),
        maxJitterMs: Number(health.maxJitterMs ?? 10000),
        config: orgConfig,
        quota,
        logs
      });
    } catch (bridgeErr) {
      return sendJson(res, 200, {
        ok: true,
        configured: true,
        bridgeReachable: false,
        sessionStatus: 'UNREACHABLE',
        connected: false,
        phone: null,
        qrAvailable: false,
        bridgeError: bridgeErr.message,
        config: orgConfig,
        quota,
        logs
      });
    }
  } catch (err) {
    console.error('[api/whatsapp/status] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: 'Failed to load WhatsApp bridge status.' });
  }
};
