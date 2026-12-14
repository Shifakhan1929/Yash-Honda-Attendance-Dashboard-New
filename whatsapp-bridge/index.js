import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import pino from 'pino';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function loadEnvFiles(baseDir = __dirname) {
  for (const name of ['.env.local', '.env']) {
    const envPath = path.resolve(baseDir, name);
    if (!fs.existsSync(envPath)) continue;
    try {
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
        if (!match || match[1].startsWith('#')) continue;
        const key = match[1];
        let val = (match[2] || '').trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (process.env[key] === undefined) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignore unreadable env file
    }
  }
}

loadEnvFiles();

export function getIstDateIso(nowMs = Date.now()) {
  const ist = new Date(nowMs + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export function getIstClockHhmm(nowMs = Date.now()) {
  const ist = new Date(nowMs + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(11, 16);
}

export function normalizePhoneToJid(rawPhone, defaultCountryCode = '91') {
  const raw = String(rawPhone || '').trim();
  if (!raw) return null;
  if (raw.includes('@s.whatsapp.net')) {
    const digits = raw.split('@')[0].replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return null;
    return { digits, jid: `${digits}@s.whatsapp.net` };
  }
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }
  const cc = String(defaultCountryCode || '').replace(/\D/g, '');
  if (digits.length === 10 && cc) {
    digits = cc + digits;
  }
  if (digits.length < 10 || digits.length > 15) return null;
  return { digits, jid: `${digits}@s.whatsapp.net` };
}

export function appendContactFooter(text, footerText) {
  const body = String(text || '').trim();
  const footer = String(footerText || '').trim();
  if (!footer) return body;
  if (body.includes(footer)) return body;
  return `${body}\n\n_${footer}_`;
}

function timingSafeMatch(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createBridgeService(options = {}) {
  const port = Number(options.port ?? process.env.PORT ?? 3002);
  const bridgeSecret = String(
    options.bridgeSecret ??
      process.env.WHATSAPP_BRIDGE_SECRET ??
      process.env.WA_WORKER_SECRET ??
      ''
  ).trim();

  const backendSyncUrl = String(
    options.backendSyncUrl ??
      process.env.BACKEND_SESSION_SYNC_URL ??
      (process.env.BACKEND_BASE_URL
        ? `${String(process.env.BACKEND_BASE_URL).replace(/\/+$/, '')}/api/whatsapp/session-sync`
        : '')
  ).trim();

  const sessionKey = String(options.sessionKey ?? process.env.WHATSAPP_SESSION_KEY ?? 'default').trim() || 'default';
  const defaultMinIntervalMs = options.minIntervalMs !== undefined
    ? Math.max(0, Number(options.minIntervalMs))
    : Math.max(0, Number(process.env.MIN_INTERVAL_MS ?? 15000));
  const defaultMaxJitterMs = options.maxJitterMs !== undefined
    ? Math.max(0, Number(options.maxJitterMs))
    : Math.max(0, Number(process.env.MAX_JITTER_MS ?? 10000));
  const lockIntervalForTests = (options.minIntervalMs !== undefined || options.maxJitterMs !== undefined) && !options.allowDynamicInterval;
  const dailyMaxMessages = Math.max(1, Number(options.dailyMaxMessages ?? process.env.DAILY_MAX_MESSAGES ?? 50));
  const defaultCountryCode = String(options.defaultCountryCode ?? process.env.DEFAULT_COUNTRY_CODE ?? '91').replace(/\D/g, '');
  const saveNumberFooter = String(
    options.saveNumberFooter ??
      process.env.SAVE_NUMBER_FOOTER ??
      'Please save this official Yash Honda HR number in your contacts to ensure uninterrupted attendance alerts.'
  ).trim();
  const typingSimulationMs = options.typingSimulationMs !== undefined
    ? Math.max(0, Number(options.typingSimulationMs))
    : 1600;

  const authDir = path.resolve(options.authDir || process.env.WA_AUTH_DIR || path.join(__dirname, 'auth_info_baileys'));
  const dataDir = path.resolve(options.dataDir || process.env.WA_DATA_DIR || path.join(__dirname, 'data'));
  const stateFile = path.join(dataDir, 'state.json');

  const socketFactory = options.socketFactory || null;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  let sock = null;
  let currentQrCode = null;
  let connectionState = 'DISCONNECTED'; // DISCONNECTED | STARTING | SCAN_QR_CODE | WORKING
  let connectedPhone = null;
  let lastError = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let connectingPromise = null;
  let isProcessingQueue = false;
  let lastSentAtMs = 0;
  let syncTimeout = null;
  let schedulerInterval = null;
  let server = null;
  let shutDown = false;

  function createEmptyState() {
    return {
      queue: [],
      sentTodayDate: getIstDateIso(),
      sentTodayCount: 0,
      dedupKeys: [],
      recentLogs: [],
      scheduleConfig: {
        enabled: false,
        triggerActive: false,
        triggerMode: 'scheduled_time',
        timeIST: '',
        delaySeconds: Math.round(defaultMinIntervalMs / 1000),
        minIntervalMs: defaultMinIntervalMs,
        maxJitterMs: defaultMaxJitterMs,
        triggers: { late: true, early: false, absent: false, payslip: false },
        lastRunDate: ''
      },
      scheduledMessages: []
    };
  }

  function getConfiguredMinIntervalMs() {
    const raw = Number(state?.scheduleConfig?.minIntervalMs);
    return Number.isFinite(raw) && raw >= 0 ? Math.min(3600000, Math.round(raw)) : defaultMinIntervalMs;
  }

  function getConfiguredMaxJitterMs() {
    const raw = Number(state?.scheduleConfig?.maxJitterMs);
    return Number.isFinite(raw) && raw >= 0 ? Math.min(60000, Math.round(raw)) : defaultMaxJitterMs;
  }

  function getSleepMinIntervalMs() {
    return lockIntervalForTests ? defaultMinIntervalMs : getConfiguredMinIntervalMs();
  }

  function getSleepMaxJitterMs() {
    return lockIntervalForTests ? defaultMaxJitterMs : getConfiguredMaxJitterMs();
  }

  function loadStateFromDisk() {
    try {
      if (fs.existsSync(stateFile)) {
        const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        const empty = createEmptyState();
        return {
          ...empty,
          queue: Array.isArray(raw.queue) ? raw.queue : [],
          sentTodayDate: raw.sentTodayDate || empty.sentTodayDate,
          sentTodayCount: Number(raw.sentTodayCount || 0),
          dedupKeys: Array.isArray(raw.dedupKeys) ? raw.dedupKeys : [],
          recentLogs: Array.isArray(raw.recentLogs) ? raw.recentLogs : [],
          scheduleConfig: raw.scheduleConfig && typeof raw.scheduleConfig === 'object'
            ? { ...empty.scheduleConfig, ...raw.scheduleConfig }
            : empty.scheduleConfig,
          scheduledMessages: Array.isArray(raw.scheduledMessages) ? raw.scheduledMessages : []
        };
      }
    } catch (err) {
      console.warn('[whatsapp-bridge] Failed to read local state:', err.message);
    }
    return createEmptyState();
  }

  let state = loadStateFromDisk();

  function resetDailyIfNeeded() {
    const today = getIstDateIso();
    if (state.sentTodayDate !== today) {
      state.sentTodayDate = today;
      state.sentTodayCount = 0;
      state.dedupKeys = [];
    }
  }

  function saveStateLocal() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      state.recentLogs = state.recentLogs.slice(0, 100);
      state.dedupKeys = state.dedupKeys.slice(-500);
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    } catch (err) {
      console.warn('[whatsapp-bridge] Failed to save local state:', err.message);
    }
  }

  function buildSerializableQueueState() {
    return {
      queue: state.queue,
      sentTodayDate: state.sentTodayDate,
      sentTodayCount: state.sentTodayCount,
      dedupKeys: state.dedupKeys.slice(-500),
      recentLogs: state.recentLogs.slice(0, 50),
      scheduleConfig: state.scheduleConfig,
      scheduledMessages: state.scheduledMessages
    };
  }

  async function syncToBackend({ clearAuth = false, deliveryUpdate = null } = {}) {
    if (!backendSyncUrl || !bridgeSecret || !fetchImpl) return false;
    try {
      let authFiles = undefined;
      if (!clearAuth && fs.existsSync(authDir)) {
        const files = fs.readdirSync(authDir).filter((f) => f.endsWith('.json'));
        if (files.length > 0) {
          authFiles = {};
          for (const f of files) {
            authFiles[f] = fs.readFileSync(path.join(authDir, f), 'utf8');
          }
        }
      }

      const payload = {
        sessionKey,
        status: connectionState,
        connectedPhone,
        clearAuth: Boolean(clearAuth),
        ...(authFiles ? { authFiles } : {}),
        queueState: buildSerializableQueueState(),
        ...(deliveryUpdate ? { deliveryUpdate } : {})
      };

      const res = await fetchImpl(backendSyncUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bridgeSecret}`
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000)
      });

      if (!res.ok) {
        console.warn(`[whatsapp-bridge] Session sync returned HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[whatsapp-bridge] Session sync failed:', err.message);
      return false;
    }
  }

  function scheduleSyncToBackend() {
    if (!backendSyncUrl || !bridgeSecret) return;
    if (syncTimeout) clearTimeout(syncTimeout);
    syncTimeout = setTimeout(() => {
      syncToBackend().catch(() => {});
    }, 4000);
    if (typeof syncTimeout.unref === 'function') syncTimeout.unref();
  }

  async function restoreFromBackend() {
    if (!backendSyncUrl || !bridgeSecret || !fetchImpl) return false;
    try {
      const sep = backendSyncUrl.includes('?') ? '&' : '?';
      const url = `${backendSyncUrl}${sep}sessionKey=${encodeURIComponent(sessionKey)}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${bridgeSecret}`
        },
        signal: AbortSignal.timeout(10000)
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return false;

      let restoredFiles = 0;
      if (data.authFiles && typeof data.authFiles === 'object') {
        const entries = Object.entries(data.authFiles);
        if (entries.length > 0) {
          fs.mkdirSync(authDir, { recursive: true });
          for (const [rawName, content] of entries) {
            const safeName = path.basename(String(rawName || ''));
            if (!safeName.endsWith('.json') || typeof content !== 'string') continue;
            fs.writeFileSync(path.join(authDir, safeName), content, 'utf8');
            restoredFiles += 1;
          }
        }
      }

      if (data.queueState && typeof data.queueState === 'object') {
        const qs = data.queueState;
        if (state.recentLogs.length === 0 && Array.isArray(qs.recentLogs)) {
          state.recentLogs = qs.recentLogs;
        }
        if (state.queue.length === 0 && Array.isArray(qs.queue)) {
          state.queue = qs.queue;
        }
        if (qs.sentTodayDate === getIstDateIso() && Number(qs.sentTodayCount || 0) > state.sentTodayCount) {
          state.sentTodayDate = qs.sentTodayDate;
          state.sentTodayCount = Number(qs.sentTodayCount || 0);
        }
        if (Array.isArray(qs.dedupKeys) && state.dedupKeys.length === 0) {
          state.dedupKeys = qs.dedupKeys;
        }
        if (qs.scheduleConfig && typeof qs.scheduleConfig === 'object') {
          state.scheduleConfig = { ...state.scheduleConfig, ...qs.scheduleConfig };
        }
        if (Array.isArray(qs.scheduledMessages) && state.scheduledMessages.length === 0) {
          state.scheduledMessages = qs.scheduledMessages;
        }
        saveStateLocal();
      }

      if (restoredFiles > 0) {
        console.log(`[whatsapp-bridge] Restored ${restoredFiles} Baileys auth files from PostgreSQL backup.`);
      }
      return restoredFiles > 0;
    } catch (err) {
      console.warn('[whatsapp-bridge] Backend session restore notice:', err.message);
      return false;
    }
  }

  async function sendSingleMessage(jid, text, { includeFooter = true, footerText = '' } = {}) {
    if (!sock || connectionState !== 'WORKING') {
      throw new Error('WhatsApp bridge is not connected. Scan QR code first.');
    }

    if (typingSimulationMs > 0 && typeof sock.sendPresenceUpdate === 'function') {
      try {
        await sock.sendPresenceUpdate('composing', jid);
        await sleep(typingSimulationMs + Math.floor(Math.random() * 700));
        await sock.sendPresenceUpdate('paused', jid);
      } catch {
        // Presence update is best-effort
      }
    }

    const resolvedFooter = String(footerText || '').trim() || saveNumberFooter;
    const finalText = includeFooter ? appendContactFooter(text, resolvedFooter) : String(text || '').trim();
    const sent = await sock.sendMessage(jid, { text: finalText });
    return {
      messageId: sent?.key?.id || `wa-${Date.now()}`,
      text: finalText
    };
  }

  async function processQueueLoop() {
    if (isProcessingQueue || shutDown) return;
    isProcessingQueue = true;

    try {
      while (state.queue.length > 0 && !shutDown) {
        resetDailyIfNeeded();
        if (connectionState !== 'WORKING' || !sock) {
          console.log('[whatsapp-bridge] Queue paused while WhatsApp socket is not connected.');
          break;
        }

        const job = state.queue[0];
        if (!job.bypassDailyLimit && state.sentTodayCount >= dailyMaxMessages) {
          console.warn(`[whatsapp-bridge] Daily limit (${dailyMaxMessages}) reached. Pausing remaining ${state.queue.length} messages.`);
          break;
        }

        // Enforce anti-ban pacing even across separate /queue/enqueue batches
        if (lastSentAtMs > 0 && !shutDown) {
          const stepMinMs = getSleepMinIntervalMs();
          const stepJitterMs = getSleepMaxJitterMs();
          const jitter = stepJitterMs > 0 ? Math.floor(Math.random() * (stepJitterMs + 1)) : 0;
          const targetWaitMs = stepMinMs + jitter;
          const elapsedMs = Date.now() - lastSentAtMs;
          if (targetWaitMs > elapsedMs) {
            await sleep(targetWaitMs - elapsedMs);
          }
          if (shutDown || connectionState !== 'WORKING' || !sock) {
            continue;
          }
        }

        state.queue.shift();
        saveStateLocal();

        try {
          const sent = await sendSingleMessage(job.jid, job.text, {
            includeFooter: job.includeFooter !== false,
            footerText: job.footerText || ''
          });
          lastSentAtMs = Date.now();
          state.sentTodayCount += 1;
          if (job.dedupKey && !state.dedupKeys.includes(job.dedupKey)) {
            state.dedupKeys.push(job.dedupKey);
          }

          const logEntry = {
            id: job.refId || job.id,
            timestamp: new Date().toISOString(),
            recipient: job.name ? `${job.name} (${job.phone})` : job.phone,
            phone: job.phone,
            empKey: job.empKey || '',
            type: job.type || 'Attendance Alert',
            status: 'Delivered',
            messageId: sent.messageId
          };
          state.recentLogs.unshift(logEntry);
          saveStateLocal();
          scheduleSyncToBackend();

          if (job.refId) {
            syncToBackend({
              deliveryUpdate: {
                refId: job.refId,
                status: 'Delivered',
                messageId: sent.messageId,
                deliveredAt: logEntry.timestamp
              }
            }).catch(() => {});
          }
        } catch (err) {
          lastSentAtMs = Date.now();
          const failEntry = {
            id: job.refId || job.id,
            timestamp: new Date().toISOString(),
            recipient: job.name ? `${job.name} (${job.phone})` : job.phone,
            phone: job.phone,
            empKey: job.empKey || '',
            type: job.type || 'Attendance Alert',
            status: 'Failed',
            error: err.message
          };
          state.recentLogs.unshift(failEntry);
          saveStateLocal();
          scheduleSyncToBackend();

          if (job.refId) {
            syncToBackend({
              deliveryUpdate: {
                refId: job.refId,
                status: 'Failed',
                error: err.message,
                deliveredAt: failEntry.timestamp
              }
            }).catch(() => {});
          }
        }

        if (state.queue.length > 0 && !shutDown) {
          const stepMinMs = getSleepMinIntervalMs();
          const stepJitterMs = getSleepMaxJitterMs();
          const jitter = stepJitterMs > 0 ? Math.floor(Math.random() * (stepJitterMs + 1)) : 0;
          const waitMs = stepMinMs + jitter;
          if (waitMs > 0) {
            await sleep(waitMs);
          }
        }
      }
    } finally {
      isProcessingQueue = false;
    }
  }

  async function startWhatsAppBridge() {
    if (shutDown) return;
    if (connectingPromise) return connectingPromise;
    if (sock && (connectionState === 'WORKING' || connectionState === 'SCAN_QR_CODE')) {
      return;
    }

    connectingPromise = (async () => {
      try {
        connectionState = 'STARTING';
        lastError = null;

        if (!fs.existsSync(path.join(authDir, 'creds.json'))) {
          fs.mkdirSync(authDir, { recursive: true });
          await restoreFromBackend();
        }

        if (socketFactory) {
          sock = await socketFactory({
            authDir,
            onQr: (qr) => {
              currentQrCode = qr;
              connectionState = 'SCAN_QR_CODE';
            },
            onOpen: (phone) => {
              connectionState = 'WORKING';
              connectedPhone = phone || '919999999999';
              currentQrCode = null;
              reconnectAttempts = 0;
              if (state.queue.length > 0) {
                processQueueLoop().catch(() => {});
              }
            },
            onClose: (statusCode) => {
              connectionState = 'DISCONNECTED';
              connectedPhone = null;
              if (statusCode === DisconnectReason.loggedOut) {
                fs.rmSync(authDir, { recursive: true, force: true });
                currentQrCode = null;
              }
            }
          });
          return;
        }

        const logger = pino({ level: 'silent' });
        const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);
        let version;
        try {
          const verInfo = await fetchLatestBaileysVersion();
          version = verInfo.version;
        } catch {
          version = undefined;
        }

        const nextSock = makeWASocket({
          ...(version ? { version } : {}),
          auth: {
            creds: authState.creds,
            keys: makeCacheableSignalKeyStore(authState.keys, logger)
          },
          logger,
          printQRInTerminal: false,
          syncFullHistory: false,
          markOnlineOnConnect: false,
          keepAliveIntervalMs: 25_000,
          connectTimeoutMs: 60_000,
          defaultQueryTimeoutMs: 60_000,
          browser: ['Yash Honda HR', 'Chrome', '124.0.0.0']
        });

        sock = nextSock;

        nextSock.ev.on('creds.update', async () => {
          await saveCreds();
          scheduleSyncToBackend();
        });

        nextSock.ev.on('connection.update', async (update) => {
          if (sock !== nextSock) return;
          const { connection, lastDisconnect, qr } = update;

          if (qr) {
            currentQrCode = qr;
            connectionState = 'SCAN_QR_CODE';
            if (process.env.PRINT_QR_TERMINAL === '1') {
              console.log('\n[whatsapp-bridge] Scan QR with WhatsApp -> Linked Devices:\n');
              qrcodeTerminal.generate(qr, { small: true });
            }
          }

          if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const errMsg = lastDisconnect?.error?.message || `Connection closed (${statusCode || 'unknown'})`;
            const isLoggedOut = statusCode === DisconnectReason.loggedOut;
            connectionState = 'DISCONNECTED';
            connectedPhone = null;
            lastError = isLoggedOut ? 'WhatsApp session logged out from phone.' : errMsg;
            sock = null;

            console.log(`[whatsapp-bridge] Connection closed (code=${statusCode}). loggedOut=${isLoggedOut}`);

            if (isLoggedOut) {
              currentQrCode = null;
              fs.rmSync(authDir, { recursive: true, force: true });
              await syncToBackend({ clearAuth: true });
              if (!shutDown) {
                reconnectTimer = setTimeout(() => startWhatsAppBridge().catch(() => {}), 2000);
              }
            } else if (!shutDown) {
              reconnectAttempts += 1;
              const delayMs = Math.min(30000, 3000 * Math.pow(1.5, Math.min(reconnectAttempts - 1, 5)));
              reconnectTimer = setTimeout(() => startWhatsAppBridge().catch(() => {}), delayMs);
            }
          } else if (connection === 'open') {
            connectionState = 'WORKING';
            currentQrCode = null;
            lastError = null;
            reconnectAttempts = 0;
            const userJid = nextSock?.user?.id || '';
            connectedPhone = (userJid.split(':')[0] || userJid.split('@')[0] || '').replace(/\D/g, '') || null;
            console.log(`[whatsapp-bridge] Connected successfully as +${connectedPhone || 'unknown'}`);
            await syncToBackend();
            if (state.queue.length > 0) {
              processQueueLoop().catch(() => {});
            }
          }
        });

        // Ignore incoming chat history/messages since Yash Honda bridge is outbound alerts only
        nextSock.ev.on('messages.upsert', () => {});
      } catch (err) {
        lastError = err.message;
        connectionState = 'DISCONNECTED';
        console.error('[whatsapp-bridge] Startup error:', err.message);
        if (!shutDown) {
          reconnectTimer = setTimeout(() => startWhatsAppBridge().catch(() => {}), 5000);
        }
      } finally {
        connectingPromise = null;
      }
    })();

    return connectingPromise;
  }

  function isAuthorized(req, reqUrl) {
    if (!bridgeSecret) {
      return process.env.NODE_ENV !== 'production';
    }
    const authHeader = req.headers.authorization || req.headers.Authorization || '';
    const bearer = String(authHeader).replace(/^Bearer\s+/i, '').trim();
    const headerSecret = String(req.headers['x-whatsapp-bridge-secret'] || '').trim();
    const queryToken = reqUrl ? String(reqUrl.searchParams.get('token') || '').trim() : '';
    return (
      timingSafeMatch(bearer, bridgeSecret) ||
      timingSafeMatch(headerSecret, bridgeSecret) ||
      timingSafeMatch(queryToken, bridgeSecret)
    );
  }

  function enqueueMessages(items = [], { bypassDailyLimit = false, minIntervalMs: overrideMinMs, maxJitterMs: overrideJitterMs, delaySeconds } = {}) {
    resetDailyIfNeeded();
    const resolvedMinMs = overrideMinMs !== undefined && Number.isFinite(Number(overrideMinMs))
      ? Math.max(0, Math.min(3600000, Math.round(Number(overrideMinMs))))
      : (delaySeconds !== undefined && Number.isFinite(Number(delaySeconds))
        ? Math.max(0, Math.min(3600000, Math.round(Number(delaySeconds) * 1000)))
        : null);
    if (resolvedMinMs !== null) {
      state.scheduleConfig.minIntervalMs = resolvedMinMs;
      state.scheduleConfig.delaySeconds = Math.round(resolvedMinMs / 1000);
    }
    if (overrideJitterMs !== undefined && Number.isFinite(Number(overrideJitterMs))) {
      state.scheduleConfig.maxJitterMs = Math.max(0, Math.min(60000, Math.round(Number(overrideJitterMs))));
    }
    let queued = 0;
    let skippedDuplicate = 0;
    let skippedInvalid = 0;
    const queuedItems = [];

    for (const item of items) {
      const normalized = normalizePhoneToJid(item?.phone, defaultCountryCode);
      const text = String(item?.text || '').trim();
      if (!normalized || !text) {
        skippedInvalid += 1;
        continue;
      }

      const dedupKey = item.dedupKey ? String(item.dedupKey).trim() : '';
      if (
        dedupKey &&
        (state.dedupKeys.includes(dedupKey) || state.queue.some((q) => q.dedupKey === dedupKey))
      ) {
        skippedDuplicate += 1;
        continue;
      }

      const refId = item.refId ? String(item.refId) : `WA-${Math.floor(1000 + Math.random() * 9000)}`;
      const entry = {
        id: refId,
        refId,
        jid: normalized.jid,
        phone: normalized.digits,
        name: String(item.name || '').trim(),
        empKey: String(item.empKey || '').trim(),
        type: String(item.type || 'Attendance Alert').trim(),
        text,
        dedupKey,
        includeFooter: item.includeFooter !== false,
        footerText: String(item.footerText || '').trim(),
        bypassDailyLimit: Boolean(bypassDailyLimit)
      };

      state.queue.push(entry);
      queuedItems.push({ refId: entry.refId, phone: entry.phone, name: entry.name, type: entry.type });
      queued += 1;
    }

    saveStateLocal();
    scheduleSyncToBackend();
    if (queued > 0) {
      processQueueLoop().catch((err) => console.error('[whatsapp-bridge] Queue loop error:', err.message));
    }

    const avgStepMs = getConfiguredMinIntervalMs() + getConfiguredMaxJitterMs() / 2;
    return {
      ok: true,
      queued,
      skippedDuplicate,
      skippedInvalid,
      queuedItems,
      queueLength: state.queue.length,
      minIntervalMs: getConfiguredMinIntervalMs(),
      maxJitterMs: getConfiguredMaxJitterMs(),
      estimatedMinutes: state.queue.length > 0 ? Math.max(1, Math.ceil((state.queue.length * avgStepMs) / 60000)) : 0
    };
  }

  server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || `localhost:${port}`}`);
    const pathname = reqUrl.pathname.replace(/\/+$/, '') || '/';

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-whatsapp-bridge-secret');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // Unauthenticated public liveness endpoint for Render health checks (reveals no PII/logs)
      if (req.method === 'GET' && (pathname === '/' || pathname === '/health')) {
        resetDailyIfNeeded();
        if (!isAuthorized(req, reqUrl)) {
          return sendJson(res, 200, {
            ok: true,
            service: 'yash-honda-whatsapp-bridge',
            engine: 'Baileys',
            status: connectionState,
            qrAvailable: Boolean(currentQrCode),
            uptime: Math.floor(process.uptime())
          });
        }

        return sendJson(res, 200, {
          ok: true,
          authenticated: true,
          service: 'yash-honda-whatsapp-bridge',
          engine: 'Baileys',
          session: sessionKey,
          sessionStatus: connectionState,
          connected: connectionState === 'WORKING',
          phone: connectedPhone,
          qrAvailable: Boolean(currentQrCode),
          lastError,
          queueLength: state.queue.length,
          isProcessing: isProcessingQueue,
          sentTodayDate: state.sentTodayDate,
          sentTodayCount: state.sentTodayCount,
          dailyMaxMessages,
          minIntervalMs: getConfiguredMinIntervalMs(),
          maxJitterMs: getConfiguredMaxJitterMs(),
          recentLogs: state.recentLogs.slice(0, 30),
          scheduleConfig: state.scheduleConfig,
          scheduledMessagesCount: state.scheduledMessages.length,
          uptime: Math.floor(process.uptime())
        });
      }

      if (!isAuthorized(req, reqUrl)) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing bridge secret.' });
      }

      if (req.method === 'GET' && pathname === '/qr') {
        await startWhatsAppBridge();
        if (connectionState === 'WORKING') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!DOCTYPE html><html><body style="font-family:system-ui;text-align:center;padding:48px;background:#0f172a;color:#fff;">
            <h2 style="color:#10b981;">WhatsApp Connected</h2>
            <p>Linked Number: <b>+${connectedPhone || ''}</b></p>
            <p style="color:#94a3b8;">You can close this window and return to Yash Honda Setup.</p>
          </body></html>`);
          return;
        }
        if (!currentQrCode) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!DOCTYPE html><html><body style="font-family:system-ui;text-align:center;padding:48px;background:#0f172a;color:#fff;">
            <h2>Generating WhatsApp QR Code...</h2>
            <script>setTimeout(() => location.reload(), 2500);</script>
          </body></html>`);
          return;
        }
        const qrDataUrl = await QRCode.toDataURL(currentQrCode);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html><body style="font-family:system-ui;text-align:center;padding:40px;background:#0f172a;color:#fff;">
          <h2>Link Yash Honda WhatsApp</h2>
          <p style="color:#cbd5e1;">WhatsApp -> Settings -> Linked Devices -> Link a Device</p>
          <div style="background:#fff;display:inline-block;padding:16px;border-radius:16px;margin-top:16px;">
            <img src="${qrDataUrl}" width="280" height="280" alt="WhatsApp QR Code" />
          </div>
          <script>setTimeout(() => location.reload(), 12000);</script>
        </body></html>`);
        return;
      }

      if (req.method === 'GET' && pathname === '/session/qr') {
        await startWhatsAppBridge();
        if (connectionState === 'WORKING') {
          return sendJson(res, 200, {
            ok: true,
            status: 'WORKING',
            connected: true,
            phone: connectedPhone,
            qrDataUrl: null
          });
        }
        if (!currentQrCode) {
          return sendJson(res, 200, {
            ok: true,
            status: connectionState,
            connected: false,
            phone: null,
            qrDataUrl: null,
            lastError
          });
        }
        const qrDataUrl = await QRCode.toDataURL(currentQrCode, { width: 300, margin: 2 });
        return sendJson(res, 200, {
          ok: true,
          status: 'SCAN_QR_CODE',
          connected: false,
          phone: null,
          qrDataUrl
        });
      }

      if (req.method === 'POST' && pathname === '/session/start') {
        await startWhatsAppBridge();
        return sendJson(res, 200, {
          ok: true,
          status: connectionState,
          connected: connectionState === 'WORKING',
          phone: connectedPhone,
          qrAvailable: Boolean(currentQrCode)
        });
      }

      if (req.method === 'POST' && pathname === '/session/logout') {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        try {
          if (sock && typeof sock.logout === 'function') {
            await sock.logout();
          }
        } catch (err) {
          console.warn('[whatsapp-bridge] Logout notice:', err.message);
        }
        sock = null;
        connectionState = 'DISCONNECTED';
        connectedPhone = null;
        currentQrCode = null;
        fs.rmSync(authDir, { recursive: true, force: true });
        await syncToBackend({ clearAuth: true });
        setTimeout(() => {
          if (!shutDown) startWhatsAppBridge().catch(() => {});
        }, 800);
        return sendJson(res, 200, { ok: true, status: 'DISCONNECTED', message: 'WhatsApp session disconnected.' });
      }

      if (req.method === 'POST' && pathname === '/send-test') {
        const body = await parseJsonBody(req);
        const normalized = normalizePhoneToJid(body.phone, defaultCountryCode);
        if (!normalized) {
          return sendJson(res, 400, { ok: false, error: 'Enter a valid recipient mobile number.' });
        }
        const text = String(body.text || '').trim();
        if (!text) {
          return sendJson(res, 400, { ok: false, error: 'Message text is required.' });
        }

        const sent = await sendSingleMessage(normalized.jid, text, { includeFooter: body.includeFooter !== false });
        resetDailyIfNeeded();
        state.sentTodayCount += 1;
        const logEntry = {
          id: body.refId || `WA-${Math.floor(1000 + Math.random() * 9000)}`,
          timestamp: new Date().toISOString(),
          recipient: body.name ? `${body.name} (${normalized.digits})` : `Test (${normalized.digits})`,
          phone: normalized.digits,
          type: String(body.type || 'Test Alert'),
          status: 'Delivered',
          messageId: sent.messageId
        };
        state.recentLogs.unshift(logEntry);
        saveStateLocal();
        scheduleSyncToBackend();

        return sendJson(res, 200, {
          ok: true,
          log: logEntry,
          messageId: sent.messageId,
          sentTodayCount: state.sentTodayCount,
          dailyMaxMessages
        });
      }

      if (req.method === 'POST' && pathname === '/queue/enqueue') {
        const body = await parseJsonBody(req);
        const items = Array.isArray(body.messages) ? body.messages : [];
        if (items.length === 0) {
          return sendJson(res, 400, { ok: false, error: 'messages array is required.' });
        }
        const enq = enqueueMessages(items, {
          bypassDailyLimit: Boolean(body.bypassDailyLimit),
          minIntervalMs: body.minIntervalMs,
          maxJitterMs: body.maxJitterMs,
          delaySeconds: body.delaySeconds
        });
        return sendJson(res, 202, enq);
      }

      if (req.method === 'GET' && pathname === '/schedule/config') {
        return sendJson(res, 200, {
          ok: true,
          scheduleConfig: state.scheduleConfig,
          scheduledMessagesCount: state.scheduledMessages.length
        });
      }

      if (req.method === 'POST' && pathname === '/schedule/config') {
        const body = await parseJsonBody(req);
        const rawMinMs = body.minIntervalMs !== undefined
          ? Number(body.minIntervalMs)
          : (body.delaySeconds !== undefined ? Number(body.delaySeconds) * 1000 : Number(state.scheduleConfig.minIntervalMs));
        const nextMinMs = Number.isFinite(rawMinMs) && rawMinMs >= 0
          ? Math.min(3600000, Math.round(rawMinMs))
          : defaultMinIntervalMs;
        const rawJitterMs = body.maxJitterMs !== undefined ? Number(body.maxJitterMs) : Number(state.scheduleConfig.maxJitterMs);
        const nextJitterMs = Number.isFinite(rawJitterMs) && rawJitterMs >= 0
          ? Math.min(60000, Math.round(rawJitterMs))
          : defaultMaxJitterMs;
        const nextTimeIst = body.timeIST === ''
          ? ''
          : (/^\d{2}:\d{2}$/.test(String(body.timeIST || ''))
            ? String(body.timeIST)
            : (state.scheduleConfig.timeIST || ''));

        state.scheduleConfig = {
          enabled: Boolean(body.enabled),
          triggerActive: body.triggerActive !== undefined ? Boolean(body.triggerActive) : Boolean(body.enabled || state.scheduleConfig.triggerActive),
          triggerMode: body.triggerMode ? String(body.triggerMode) : (state.scheduleConfig.triggerMode || 'scheduled_time'),
          timeIST: nextTimeIst,
          delaySeconds: Math.round(nextMinMs / 1000),
          minIntervalMs: nextMinMs,
          maxJitterMs: nextJitterMs,
          triggers: body.triggers && typeof body.triggers === 'object'
            ? body.triggers
            : state.scheduleConfig.triggers,
          lastRunDate: state.scheduleConfig.lastRunDate || ''
        };
        if (Array.isArray(body.scheduledMessages)) {
          state.scheduledMessages = body.scheduledMessages
            .filter((m) => normalizePhoneToJid(m?.phone, defaultCountryCode) && m?.text)
            .map((m) => ({
              phone: String(m.phone),
              name: String(m.name || ''),
              empKey: String(m.empKey || ''),
              type: String(m.type || 'Attendance Alert'),
              text: String(m.text),
              dedupKey: String(m.dedupKey || '')
            }));
        }
        saveStateLocal();
        scheduleSyncToBackend();
        return sendJson(res, 200, {
          ok: true,
          scheduleConfig: state.scheduleConfig,
          scheduledMessagesCount: state.scheduledMessages.length
        });
      }

      return sendJson(res, 404, { ok: false, error: `Route not found: ${pathname}` });
    } catch (err) {
      console.error('[whatsapp-bridge] Request error:', err.message);
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  });

  if (options.enableScheduler !== false) {
    schedulerInterval = setInterval(() => {
      try {
        resetDailyIfNeeded();
        const cfg = state.scheduleConfig;
        if (!cfg || !cfg.enabled || !cfg.timeIST) return;
        const todayIso = getIstDateIso();
        const hhmm = getIstClockHhmm();
        if (hhmm === cfg.timeIST && cfg.lastRunDate !== todayIso) {
          cfg.lastRunDate = todayIso;
          if (Array.isArray(state.scheduledMessages) && state.scheduledMessages.length > 0) {
            enqueueMessages(
              state.scheduledMessages.map((m) => ({
                ...m,
                dedupKey: m.dedupKey || `sched:${todayIso}:${m.phone}:${m.type}`
              }))
            );
          } else {
            saveStateLocal();
          }
        }
      } catch (err) {
        console.error('[whatsapp-bridge] Scheduler tick error:', err.message);
      }
    }, 30000);
    if (typeof schedulerInterval.unref === 'function') schedulerInterval.unref();
  }

  return {
    server,
    start: async ({ autoConnect = true } = {}) => {
      await new Promise((resolve) => server.listen(port, resolve));
      const addr = server.address();
      const actualPort = addr && typeof addr === 'object' ? addr.port : port;
      console.log(`[whatsapp-bridge] Listening on port ${actualPort}`);
      if (autoConnect) {
        startWhatsAppBridge().catch((err) => {
          console.error('[whatsapp-bridge] Initial connect error:', err.message);
        });
      }
      return actualPort;
    },
    stop: async () => {
      shutDown = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (syncTimeout) clearTimeout(syncTimeout);
      if (schedulerInterval) clearInterval(schedulerInterval);
      try {
        if (sock && typeof sock.end === 'function') sock.end(undefined);
      } catch {
        // ignore
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
    getState: () => ({
      connectionState,
      connectedPhone,
      queueLength: state.queue.length,
      sentTodayCount: state.sentTodayCount
    })
  };
}

const isDirectEntry = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectEntry) {
  const bridge = createBridgeService();
  bridge.start({ autoConnect: true }).catch((err) => {
    console.error('[whatsapp-bridge] Fatal startup error:', err);
    process.exit(1);
  });

  const shutdown = async () => {
    await bridge.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
