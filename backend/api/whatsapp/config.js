const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  authorizeWhatsAppRequest,
  getBridgeConfig,
  callBridge,
  getWhatsAppConfig,
  saveWhatsAppConfig
} = require('../_lib/whatsapp-bridge');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  try {
    if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://localhost');
      const auth = await authorizeWhatsAppRequest(req, res, {
        requireEdit: false,
        requestedOrgKey: url.searchParams.get('orgKey')
      });
      if (!auth) return;

      const config = await getWhatsAppConfig(auth.orgKey);
      return sendJson(res, 200, { ok: true, orgKey: auth.orgKey, config });
    }

    if (req.method === 'PUT' || req.method === 'POST' || req.method === 'PATCH') {
      const body = await parseRequestBody(req).catch(() => ({}));
      const auth = await authorizeWhatsAppRequest(req, res, {
        requireEdit: true,
        requestedOrgKey: body && body.orgKey
      });
      if (!auth) return;

      const actor = String(auth.authUser.name || auth.authUser.userKey || 'Admin').slice(0, 100);
      const config = await saveWhatsAppConfig(auth.orgKey, body, actor);

      const bridgeCfg = getBridgeConfig();
      let bridgeSynced = false;
      if (bridgeCfg.configured) {
        try {
          const delaySeconds = Number.isFinite(Number(config.schedule?.delaySeconds))
            ? Math.max(0, Math.min(3600, Math.round(Number(config.schedule.delaySeconds))))
            : 10;
          await callBridge('/schedule/config', {
            method: 'POST',
            body: {
              enabled: Boolean(config.schedule?.triggerActive && config.schedule?.triggerMode === 'scheduled_time' && config.schedule?.scheduledTimeIst),
              triggerActive: Boolean(config.schedule?.triggerActive),
              triggerMode: config.schedule?.triggerMode || 'scheduled_time',
              timeIST: config.schedule?.scheduledTimeIst || '',
              delaySeconds,
              minIntervalMs: delaySeconds * 1000,
              triggers: config.triggers
            },
            timeoutMs: 8000
          });
          bridgeSynced = true;
        } catch {
          bridgeSynced = false;
        }
      }

      return sendJson(res, 200, {
        ok: true,
        orgKey: auth.orgKey,
        config,
        bridgeSynced
      });
    }

    res.setHeader('Allow', 'GET, PUT, PATCH, POST, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  } catch (err) {
    console.error('[api/whatsapp/config] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: 'Failed to update WhatsApp configuration.' });
  }
};
