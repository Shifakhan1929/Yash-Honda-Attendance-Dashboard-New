const http = require('http');
const { URL } = require('url');
const fs = require('fs');
const path = require('path');

// Load environment variables with priority:
// 1. backend/.env.local (isolated backend-specific overrides)
// 2. backend/.env (backend-specific configuration)
// 3. root .env.local (root-level overrides)
// 4. root .env
try {
  const envFiles = [
    path.resolve(__dirname, '.env.local'),
    path.resolve(__dirname, '.env'),
    path.resolve(__dirname, '../.env.local'),
    path.resolve(__dirname, '../.env')
  ];
  for (const envPath of envFiles) {
    if (fs.existsSync(envPath)) {
      const lines = fs.readFileSync(envPath, 'utf8').split('\n');
      for (const line of lines) {
        const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
        if (match && !match[1].startsWith('#')) {
          const key = match[1];
          let val = (match[2] || '').trim();
          if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
          if (process.env[key] === undefined) process.env[key] = val;
        }
      }
    }
  }
} catch (e) {
  // ignore
}

// Fail fast when a production deployment has no database configured.
// Without this guard getDatabaseMode() silently falls back to 'mock', the API
// boots healthy, and every request is served from an empty in-memory store.
const { getDatabaseMode } = require('./api/_lib/db');
const DB_MODE = getDatabaseMode();
if (DB_MODE !== 'postgres' && process.env.NODE_ENV === 'production') {
  console.error(`[backend] FATAL: DB_MODE resolved to "${DB_MODE}" but a production deployment requires PostgreSQL.`);
  console.error('[backend] Set DB_MODE=postgres and DATABASE_URL, then restart.');
  process.exit(1);
}
if (DB_MODE !== 'postgres') {
  console.warn(`[backend] WARNING: running in "${DB_MODE}" mode - data will NOT persist across restarts.`);
}

const routes = {
  '/api/health': require('./api/health'),
  '/api/state': require('./api/state'),
  '/api/audit-logs': require('./api/audit-logs'),
  '/api/ingest': require('./api/ingest'),
  '/api/cron/lock-periods': require('./api/cron/lock-periods'),
  '/api/users/reset-password': require('./api/users/reset-password'),
  '/api/users/groups': require('./api/users/groups'),
  '/api/super-admin': require('./api/super-admin/index'),
  '/api/auth/login': require('./api/auth/login'),
  '/api/auth/change-password': require('./api/auth/change-password'),
  '/api/biometrics/import-dat': require('./api/biometrics/import-dat'),
  '/api/biometrics/devices': require('./api/biometrics/devices'),
  '/api/biometrics/devices/heartbeat': require('./api/biometrics/devices').heartbeatHandler,
  '/api/employees': require('./api/employees'),
  '/api/employees/bulk-template': require('./api/employees-bulk').bulkTemplateHandler,
  '/api/employees/bulk-preview': require('./api/employees-bulk').bulkPreviewHandler,
  '/api/employees/bulk-upload': require('./api/employees-bulk').bulkUploadHandler,
  '/api/branches': require('./api/branches'),
  '/api/departments': require('./api/departments'),
  '/api/holidays': require('./api/holidays'),
  '/api/shifts': require('./api/shifts'),
  '/api/leaves': require('./api/leaves'),
  '/api/leaves/action': require('./api/leaves'),
  '/api/regularizations': require('./api/regularizations'),
  '/api/regularizations/action': require('./api/regularizations'),
  '/api/shifts/assign': require('./api/shifts'),
  '/api/shifts/schedule': require('./api/shifts'),
  '/api/rules': require('./api/rules'),
  '/api/geofence': require('./api/geofence'),
  '/api/geofence/me': require('./api/geofence'),
  '/api/geofence/punch': require('./api/geofence'),
  '/api/realtime/version': require('./api/realtime'),
  '/api/rbac': require('./api/rbac'),
  '/api/pwa/vapid': require('./api/pwa/subscribe'),
  '/api/pwa/subscribe': require('./api/pwa/subscribe'),
  '/api/pwa/send': require('./api/pwa/send'),
  '/api/pwa/notifications': require('./api/pwa/notifications'),
  '/api/pwa/version': require('./api/pwa/version'),
  '/api/employee/notifications': require('./api/employee/notifications'),
  '/api/whatsapp/status': require('./api/whatsapp/status'),
  '/api/whatsapp/qr': require('./api/whatsapp/qr'),
  '/api/whatsapp/config': require('./api/whatsapp/config'),
  '/api/whatsapp/send': require('./api/whatsapp/send'),
  '/api/whatsapp/logs': require('./api/whatsapp/logs'),
  '/api/whatsapp/preference': require('./api/whatsapp/preference'),
  '/api/whatsapp/session-sync': require('./api/whatsapp/session-sync'),
  '/api/biometrics/reconcile': require('./api/biometrics/reconcile'),
  '/api/biometrics/history': require('./api/biometrics/history'),
  '/api/biometrics/notes': require('./api/biometrics/notes'),
  '/api/biometrics/simulate-punch': require('./api/biometrics/simulate-punch'),
  '/api/biometrics/push': require('./api/biometrics/push'),
  '/api/biometrics/adms-sync': require('./api/biometrics/adms-commands').adminQueueHandler,
  '/iclock/cdata': require('./api/biometrics/push'),
  '/iclock/cdata.aspx': require('./api/biometrics/push'),
  '/iclock/getrequest': require('./api/biometrics/adms-commands').getRequestHandler,
  '/iclock/getrequest.aspx': require('./api/biometrics/adms-commands').getRequestHandler,
  '/iclock/devicecmd': require('./api/biometrics/adms-commands').deviceCmdHandler,
  '/iclock/devicecmd.aspx': require('./api/biometrics/adms-commands').deviceCmdHandler
};

const server = http.createServer(async (req, res) => {
  // Exact-match allow-list. A suffix wildcard such as `.vercel.app` would let any
  // Vercel deployment on the internet call this API with a user's token.
  const allowedOrigins = [
    'https://yash-honda-attendance-dashboard-new.vercel.app',
    'http://localhost:3000',
    'http://localhost:5173'
  ];
  if (process.env.FRONTEND_URL && !allowedOrigins.includes(process.env.FRONTEND_URL)) {
    allowedOrigins.push(process.env.FRONTEND_URL);
  }

  const origin = req.headers.origin;
  const isAllowed = !origin || allowedOrigins.includes(origin);

  if (isAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin || allowedOrigins[0]);
  }
  // Unlisted origins get no CORS header at all - the browser blocks the response.
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3001'}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

  req.query = Object.fromEntries(parsedUrl.searchParams.entries());

  const handler = routes[pathname];
  if (handler) {
    try {
      await handler(req, res);
      notifyIfUninstrumented(req.method, res.statusCode, pathname);
    } catch (err) {
      console.error(`[backend-dev-server] Unhandled error on ${pathname}:`, err);
      if (!res.headersSent) {
        res.statusCode = err.statusCode || 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({
          ok: false,
          success: false,
          code: err.code || 'INTERNAL_SERVER_ERROR',
          error: 'An unexpected server error occurred. Please try again.',
          message: 'An unexpected server error occurred. Please try again.'
        }));
      }
    }
  } else {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: `Route not found: ${pathname}` }));
  }
});

const PORT = Number(process.env.PORT) || 3001;
server.listen(PORT, () => {
  console.log(`[backend-dev-server] Yash Honda Backend API listening on http://localhost:${PORT} (db mode: ${DB_MODE})`);
});

const { initWebSocketServer, broadcastAll } = require('./api/_lib/ws-server');
initWebSocketServer(server);

const { processScheduledAutoAlerts } = require('./api/_lib/notification-centre');
const {
  getBridgeConfig,
  pingBridgeKeepAlive,
  processScheduledWhatsAppAutoAlerts
} = require('./api/_lib/whatsapp-bridge');
let autoNotificationTickRunning = false;
if (DB_MODE === 'postgres' && process.env.DISABLE_NOTIFICATION_SCHEDULER !== '1') {
  const autoNotifyTimer = setInterval(async () => {
    if (autoNotificationTickRunning) return;
    autoNotificationTickRunning = true;
    try {
      const tickDate = new Date();
      await processScheduledAutoAlerts(tickDate);
      await processScheduledWhatsAppAutoAlerts(tickDate);
    } catch (err) {
      console.error('[notification-scheduler] Tick error:', err.message);
    } finally {
      autoNotificationTickRunning = false;
    }
  }, 60 * 1000);
  if (typeof autoNotifyTimer.unref === 'function') {
    autoNotifyTimer.unref();
  }
}

// Keep Render free-tier WhatsApp Bridge warm when configured
if (getBridgeConfig().configured && process.env.DISABLE_WA_BRIDGE_KEEPALIVE !== '1') {
  const waKeepAliveTimer = setInterval(() => {
    pingBridgeKeepAlive().catch(() => {});
  }, 10 * 60 * 1000);
  if (typeof waKeepAliveTimer.unref === 'function') {
    waKeepAliveTimer.unref();
  }
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Routes whose handlers already broadcast a precise resource event themselves.
const PRECISE_EVENT_ROUTES = /^\/api\/(state|health|realtime\/|whatsapp\/|employees|branches|holidays|shifts|leaves|regularizations|rules|ingest|biometrics\/(simulate-punch|import-dat|reconcile|push|notes|devices\/heartbeat))/;

/**
 * Safety net: any successful write that does not emit its own resource event
 * (user groups, password resets, RBAC, departments, devices...) still tells every
 * connected dashboard that data moved, so nothing waits for a manual reload.
 */
function notifyIfUninstrumented(method, statusCode, pathname) {
  if (!WRITE_METHODS.has(method)) return;
  if (statusCode < 200 || statusCode >= 300) return;
  if (!pathname.startsWith('/api/') || pathname.startsWith('/api/auth/')) return;
  if (PRECISE_EVENT_ROUTES.test(pathname)) return;
  broadcastAll({ type: 'DATA_CHANGED', resource: 'all', origin: pathname });
}

module.exports = server;
