const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  CRITERIA_KEYS,
  authorizeWhatsAppRequest,
  getBridgeConfig,
  callBridge,
  getWhatsAppConfig,
  insertDispatchLogs,
  listDispatchLogs,
  getQuotaSummary,
  normalizePhoneDigits,
  appendEmployeeBrandFooter,
  fetchOrgBranchBrands,
  makeRefId,
  buildBroadcastMessages,
  buildTriggerMessages,
  evaluateAndDispatchWhatsAppCriterion
} = require('../_lib/whatsapp-bridge');
const { getDatabaseMode, select } = require('../_lib/db');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  const body = await parseRequestBody(req).catch(() => ({}));
  const auth = await authorizeWhatsAppRequest(req, res, {
    requireEdit: true,
    requestedOrgKey: body && body.orgKey
  });
  if (!auth) return;

  const cfg = getBridgeConfig();
  if (!cfg.configured) {
    return sendJson(res, 400, {
      ok: false,
      configured: false,
      error: 'WA_BRIDGE_URL is not configured yet. Deploy whatsapp-bridge on Render first.'
    });
  }

  try {
    const mode = String((body && body.mode) || 'test').trim().toLowerCase();
    const actor = String(auth.authUser.name || auth.authUser.userKey || 'Admin').slice(0, 100);
    const [orgConfig, quota] = await Promise.all([
      getWhatsAppConfig(auth.orgKey),
      getQuotaSummary(auth.orgKey)
    ]);

    if (mode === 'test') {
      const digits = normalizePhoneDigits(body.phone);
      if (!digits) {
        return sendJson(res, 400, { ok: false, error: 'Enter a valid recipient WhatsApp mobile number.' });
      }
      if (quota.monthlyCount >= orgConfig.monthlyLimit) {
        return sendJson(res, 429, {
          ok: false,
          error: `Monthly WhatsApp quota (${orgConfig.monthlyLimit}) reached.`
        });
      }

      const rawText = String(body.text || '').trim();
      if (!rawText) {
        return sendJson(res, 400, { ok: false, error: 'Message text is required.' });
      }

      let recipientLoc = String(body.loc || '').trim();
      if (!recipientLoc && getDatabaseMode() === 'postgres') {
        const p10 = digits.slice(-10);
        const empMatches = await select(
          `SELECT loc FROM org_employees WHERE org_key = $1 AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2 LIMIT 1`,
          [auth.orgKey, p10]
        ).catch(() => []);
        if (empMatches && empMatches[0] && empMatches[0].loc) {
          recipientLoc = String(empMatches[0].loc);
        } else {
          const userMatches = await select(
            `SELECT location FROM provisioned_users WHERE org_key = $1 AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2 LIMIT 1`,
            [auth.orgKey, p10]
          ).catch(() => []);
          if (userMatches && userMatches[0] && userMatches[0].location) {
            recipientLoc = String(userMatches[0].location);
          } else {
            const orgLocs = await select(
              `SELECT DISTINCT loc FROM org_employees WHERE org_key = $1 AND COALESCE(loc, '') <> ''`,
              [auth.orgKey]
            ).catch(() => []);
            if (orgLocs.length > 0 && orgLocs.every((r) => /\bhairport\b/i.test(String(r.loc || '')))) {
              recipientLoc = String(orgLocs[0].loc);
            }
          }
        }
      }

      const branchBrands = await fetchOrgBranchBrands(auth.orgKey);
      const text = appendEmployeeBrandFooter(rawText, recipientLoc, branchBrands);
      const refId = makeRefId();
      const triggerType = String(body.type || 'Test Alert').slice(0, 60);
      const bridgeRes = await callBridge('/send-test', {
        method: 'POST',
        body: {
          refId,
          phone: digits,
          name: body.name || 'Test Admin',
          type: triggerType,
          text,
          includeFooter: false
        },
        timeoutMs: 25000
      });

      await insertDispatchLogs(auth.orgKey, [{
        refId,
        recipientName: body.name || 'Test Admin',
        recipientPhone: digits,
        triggerType,
        status: 'Delivered',
        messagePreview: text,
        actor
      }]);

      const [logs, nextQuota] = await Promise.all([
        listDispatchLogs(auth.orgKey, 50),
        getQuotaSummary(auth.orgKey)
      ]);

      return sendJson(res, 200, {
        ok: true,
        mode: 'test',
        refId,
        messageId: bridgeRes.messageId,
        quota: nextQuota,
        logs,
        message: `WhatsApp test message delivered to +${digits} (Ref: ${refId}).`
      });
    }

    if (mode === 'broadcast') {
      const text = String(body.text || '').trim();
      if (!text) {
        return sendJson(res, 400, { ok: false, error: 'Announcement text is required to broadcast.' });
      }

      const built = await buildBroadcastMessages({
        orgKey: auth.orgKey,
        title: body.title || '',
        text,
        targetType: body.targetType || 'all',
        targetRole: body.targetRole || '',
        targetDept: body.targetDept || '',
        targetLocation: body.targetLocation || '',
        targetEmpKey: body.targetEmpKey || ''
      });

      if (built.messages.length === 0) {
        const parts = [];
        if (built.skippedOptOut > 0) parts.push(`${built.skippedOptOut} opted out`);
        if (built.skippedNoPhone > 0) parts.push(`${built.skippedNoPhone} missing phone`);
        return sendJson(res, 400, {
          ok: false,
          error: parts.length > 0
            ? `No eligible WhatsApp recipients (${parts.join(', ')}).`
            : 'No active employees matched the selected broadcast audience.'
        });
      }

      if (quota.monthlyCount + built.messages.length > orgConfig.monthlyLimit) {
        return sendJson(res, 429, {
          ok: false,
          error: `Broadcast of ${built.messages.length} messages would exceed the ${orgConfig.monthlyLimit} monthly quota.`
        });
      }

      const delaySecs = Number.isFinite(Number(orgConfig?.schedule?.delaySeconds))
        ? Math.max(0, Math.min(3600, Math.round(Number(orgConfig.schedule.delaySeconds))))
        : 10;
      const bridgeRes = await callBridge('/queue/enqueue', {
        method: 'POST',
        body: {
          messages: built.messages,
          delaySeconds: delaySecs,
          minIntervalMs: delaySecs * 1000
        },
        timeoutMs: 20000
      });

      await insertDispatchLogs(
        auth.orgKey,
        built.messages.map((m) => ({
          refId: m.refId,
          recipientName: m.name,
          recipientPhone: m.phone,
          empKey: m.empKey,
          triggerType: body.title ? `Broadcast: ${String(body.title).slice(0, 40)}` : 'Broadcast',
          status: 'Queued',
          messagePreview: m.text,
          actor
        }))
      );

      const [logs, nextQuota] = await Promise.all([
        listDispatchLogs(auth.orgKey, 50),
        getQuotaSummary(auth.orgKey)
      ]);

      return sendJson(res, 202, {
        ok: true,
        mode: 'broadcast',
        queued: bridgeRes.queued ?? built.messages.length,
        skippedNoPhone: built.skippedNoPhone,
        skippedOptOut: built.skippedOptOut || 0,
        skippedDuplicate: bridgeRes.skippedDuplicate || 0,
        estimatedMinutes: bridgeRes.estimatedMinutes || 1,
        quota: nextQuota,
        logs,
        message: `Broadcast queued for ${bridgeRes.queued ?? built.messages.length} staff member(s) with 15-25s anti-ban pacing.`
      });
    }

    if (mode === 'criterion' || mode === 'send_criterion') {
      const criterion = String(body.criterion || '').trim();
      if (!CRITERIA_KEYS.includes(criterion)) {
        return sendJson(res, 400, { ok: false, error: 'Valid criterion key is required.' });
      }
      const result = await evaluateAndDispatchWhatsAppCriterion({
        orgKey: auth.orgKey,
        criterion,
        mode: 'manual',
        actor,
        targetDateIso: body.dateIso ? String(body.dateIso).trim() : null
      });
      return sendJson(res, result.queued > 0 ? 202 : 200, {
        mode: 'criterion',
        ...result
      });
    }

    if (mode === 'trigger') {
      const triggerKey = String(body.triggerKey || '').trim().toLowerCase();
      if (!['late', 'early', 'absent', 'payslip'].includes(triggerKey)) {
        return sendJson(res, 400, { ok: false, error: 'Valid triggerKey (late, early, absent, payslip) is required.' });
      }

      const built = await buildTriggerMessages({
        orgKey: auth.orgKey,
        triggerKey,
        dateIso: body.dateIso || null
      });

      if (built.messages.length === 0) {
        return sendJson(res, 200, {
          ok: true,
          mode: 'trigger',
          queued: 0,
          matchedCount: built.matchedCount,
          skippedNoPhone: built.skippedNoPhone,
          quota,
          logs: await listDispatchLogs(auth.orgKey, 50),
          message: built.matchedCount === 0
            ? `No active employees matched "${triggerKey}" on ${built.dateIso}.`
            : `${built.matchedCount} employee(s) matched, but none had a valid mobile number in Employee Master.`
        });
      }

      if (quota.monthlyCount + built.messages.length > orgConfig.monthlyLimit) {
        return sendJson(res, 429, {
          ok: false,
          error: `Trigger dispatch of ${built.messages.length} messages would exceed the ${orgConfig.monthlyLimit} monthly quota.`
        });
      }

      const delaySecs = Number.isFinite(Number(orgConfig?.schedule?.delaySeconds))
        ? Math.max(0, Math.min(3600, Math.round(Number(orgConfig.schedule.delaySeconds))))
        : 10;
      const bridgeRes = await callBridge('/queue/enqueue', {
        method: 'POST',
        body: {
          messages: built.messages,
          delaySeconds: delaySecs,
          minIntervalMs: delaySecs * 1000
        },
        timeoutMs: 20000
      });

      const queuedCount = Number(bridgeRes.queued || 0);
      if (queuedCount > 0) {
        const queuedRefs = new Set((bridgeRes.queuedItems || []).map((q) => q.refId));
        const toInsert = queuedRefs.size > 0
          ? built.messages.filter((m) => queuedRefs.has(m.refId))
          : built.messages;
        await insertDispatchLogs(
          auth.orgKey,
          toInsert.map((m) => ({
            refId: m.refId,
            recipientName: m.name,
            recipientPhone: m.phone,
            empKey: m.empKey,
            triggerType: m.type,
            status: 'Queued',
            messagePreview: m.text,
            dedupKey: m.dedupKey,
            actor
          }))
        );
      }

      const [logs, nextQuota] = await Promise.all([
        listDispatchLogs(auth.orgKey, 50),
        getQuotaSummary(auth.orgKey)
      ]);

      return sendJson(res, 202, {
        ok: true,
        mode: 'trigger',
        queued: queuedCount,
        matchedCount: built.matchedCount,
        skippedNoPhone: built.skippedNoPhone,
        skippedDuplicate: bridgeRes.skippedDuplicate || 0,
        estimatedMinutes: bridgeRes.estimatedMinutes || 0,
        quota: nextQuota,
        logs,
        message: queuedCount > 0
          ? `Queued ${queuedCount} WhatsApp "${triggerKey}" alert(s) for ${built.dateIso}.`
          : `All ${built.matchedCount} matching alert(s) were already sent today (deduplicated).`
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Invalid mode (expected "test", "broadcast", or "trigger").' });
  } catch (err) {
    return sendJson(res, err.status || 500, {
      ok: false,
      error: err.message || 'Failed to dispatch WhatsApp message.'
    });
  }
};
