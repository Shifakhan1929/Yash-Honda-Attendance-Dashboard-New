/**
 * Real-Time WebSocket Infrastructure & Organization-Scoped Event Bus
 *
 * Implements Master Step 5.9:
 * - Secure WebSocket server attached to existing Node.js HTTP server.
 * - Authenticates clients using RFC 7519 JWT Bearer tokens via post-handshake message.
 * - Prevents exposing JWT credentials in query parameters or request URLs.
 * - Enforces an authentication timeout (5000ms) to drop unauthenticated connections.
 * - Resolves authoritative organization scoping (org_key) from PostgreSQL provisioned_users.
 * - Strictly isolates real-time event broadcasting to authenticated clients of the target org.
 * - Periodic ping/pong heartbeat to clean up broken and zombie connections.
 * - Broadcasts lightweight event notifications (zero PII, zero payroll/attendance details).
 */

const { WebSocketServer, WebSocket } = require('ws');
const { URL } = require('url');
const { verifyToken } = require('./jwt');
const { getDatabaseMode, getSanitizedDbInfo, queryOne: pgQueryOne } = require('./db');
const { DEMO_USER_KEY, getPlayDemoConfig } = require('./demo-sandbox');

const AUTH_TIMEOUT_MS = 5000;
const HEARTBEAT_INTERVAL_MS = 30000;

let wssInstance = null;
let heartbeatInterval = null;

// Registry of authenticated clients grouped by org_key: Map<orgKey, Set<WebSocket>>
const clientsByOrg = new Map();

// Set of newly connected clients awaiting authentication: Set<WebSocket>
const unauthenticatedClients = new Set();

/**
 * Remove client from all registry collections.
 *
 * @param {WebSocket} ws
 */
function cleanupClient(ws) {
  if (ws._authTimer) {
    clearTimeout(ws._authTimer);
    ws._authTimer = null;
  }
  unauthenticatedClients.delete(ws);

  if (ws._orgKey) {
    const orgSet = clientsByOrg.get(ws._orgKey);
    if (orgSet) {
      orgSet.delete(ws);
      if (orgSet.size === 0) {
        clientsByOrg.delete(ws._orgKey);
      }
    }
  }
}

/**
 * Initialize WebSocket Server attached to an existing HTTP server.
 *
 * @param {import('http').Server} httpServer
 * @returns {WebSocketServer}
 */
function initWebSocketServer(httpServer) {
  if (wssInstance) {
    return wssInstance;
  }

  wssInstance = new WebSocketServer({ noServer: true });

  // Handle HTTP upgrade requests for /ws and /api/ws
  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const parsedUrl = new URL(request.url, `http://${request.headers.host || 'localhost:3001'}`);
      const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

      // Allow same-origin upgrades (e.g. Lightsail IP/domain, reverse proxy, localhost) + explicit allow-list
      const allowedOrigins = [
        'https://yash-honda-attendance-dashboard-new.vercel.app',
        'http://localhost:3000',
        'http://localhost:3001',
        'http://localhost:4173',
        'http://localhost:5173',
        'http://127.0.0.1:3000',
        'http://127.0.0.1:3001',
        'http://127.0.0.1:4173',
        'http://127.0.0.1:5173'
      ];
      if (process.env.FRONTEND_URL && !allowedOrigins.includes(process.env.FRONTEND_URL)) {
        allowedOrigins.push(process.env.FRONTEND_URL);
      }
      if (process.env.CORS_ORIGINS) {
        process.env.CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean).forEach(o => {
          if (!allowedOrigins.includes(o)) allowedOrigins.push(o);
        });
      }

      const origin = request.headers.origin;
      let isSameHost = false;
      if (origin && request.headers.host) {
        try {
          isSameHost = new URL(origin).host === request.headers.host;
        } catch (_) {}
      }
      const isAllowedOrigin = !origin || isSameHost || allowedOrigins.includes(origin);

      if (pathname === '/ws' || pathname === '/api/ws') {
        if (!isAllowedOrigin) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }

        wssInstance.handleUpgrade(request, socket, head, (ws) => {
          wssInstance.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    } catch (err) {
      socket.destroy();
    }
  });

  // Connection Lifecycle
  wssInstance.on('connection', (ws, req) => {
    ws._authenticated = false;
    ws._orgKey = null;
    ws._userKey = null;
    ws._isAlive = true;

    unauthenticatedClients.add(ws);

    // Enforce authentication timeout
    ws._authTimer = setTimeout(() => {
      if (!ws._authenticated) {
        cleanupClient(ws);
        try {
          ws.send(JSON.stringify({
            type: 'AUTH_TIMEOUT',
            error: 'Authentication timeout: No valid JWT token received within 5 seconds.'
          }));
          ws.close(4001, 'Authentication timeout');
        } catch (_) {}
      }
    }, AUTH_TIMEOUT_MS);

    // Heartbeat pong listener
    ws.on('pong', () => {
      ws._isAlive = true;
    });

    // Inbound Message Handler
    ws.on('message', async (raw) => {
      let data;
      try {
        data = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }

      if (!data || typeof data !== 'object') return;

      // Handle ping from client
      if (data.type === 'PING') {
        ws._isAlive = true;
        try {
          ws.send(JSON.stringify({ type: 'PONG', timestamp: Date.now() }));
        } catch (_) {}
        return;
      }

      // Handle initial authentication
      if (!ws._authenticated) {
        if (data.type !== 'AUTH' || !data.token || typeof data.token !== 'string') {
          cleanupClient(ws);
          try {
            ws.send(JSON.stringify({
              type: 'AUTH_ERROR',
              error: 'Unauthorized: Expected initial AUTH message with Bearer JWT token.'
            }));
            ws.close(4003, 'Unauthorized');
          } catch (_) {}
          return;
        }

        // 1. Verify Cryptographic JWT Signature & Expiration
        let payload;
        try {
          payload = verifyToken(data.token);
        } catch (err) {
          cleanupClient(ws);
          const isExpired = err.name === 'TokenExpiredError';
          try {
            ws.send(JSON.stringify({
              type: 'AUTH_ERROR',
              error: isExpired ? 'Unauthorized: Authentication token has expired.' : 'Unauthorized: Invalid authentication token.'
            }));
            ws.close(4003, isExpired ? 'Token expired' : 'Invalid token');
          } catch (_) {}
          return;
        }

        const userKey = payload.sub;
        if (!userKey) {
          cleanupClient(ws);
          try {
            ws.send(JSON.stringify({ type: 'AUTH_ERROR', error: 'Unauthorized: Missing subject in token.' }));
            ws.close(4003, 'Missing subject');
          } catch (_) {}
          return;
        }

        // 2. Authoritative Server-Side User & Organization Verification
        let orgKey = payload.org || 'yashhonda';
        let isDemoClient = false;

        if (payload.isDemo === true && userKey === DEMO_USER_KEY) {
          if (!getPlayDemoConfig().enabled) {
            cleanupClient(ws);
            try {
              ws.send(JSON.stringify({ type: 'AUTH_ERROR', error: 'Unauthorized: Demo sandbox disabled.' }));
              ws.close(4003, 'Demo sandbox disabled');
            } catch (_) {}
            return;
          }
          isDemoClient = true;
        } else {
          const dbMode = getDatabaseMode();

          if (dbMode === 'postgres') {
            const dbInfo = getSanitizedDbInfo();
            if (dbInfo.configured) {
              try {
                const dbRow = await pgQueryOne(
                  'SELECT user_key, org_key, role FROM provisioned_users WHERE user_key = $1 LIMIT 1',
                  [userKey]
                );
                if (!dbRow) {
                  cleanupClient(ws);
                  try {
                    ws.send(JSON.stringify({ type: 'AUTH_ERROR', error: 'Unauthorized: User account not found.' }));
                    ws.close(4003, 'User account not found');
                  } catch (_) {}
                  return;
                }
                orgKey = dbRow.org_key || 'yashhonda';
              } catch (dbErr) {
                console.error('[ws-server] DB user verification error:', dbErr);
              }
            }
          }
        }

        // 3. Mark client as Authenticated & register in org set
        if (ws._authTimer) {
          clearTimeout(ws._authTimer);
          ws._authTimer = null;
        }
        unauthenticatedClients.delete(ws);

        ws._authenticated = true;
        ws._isDemo = isDemoClient;
        ws._orgKey = orgKey.toLowerCase();
        ws._userKey = userKey;

        if (!clientsByOrg.has(ws._orgKey)) {
          clientsByOrg.set(ws._orgKey, new Set());
        }
        clientsByOrg.get(ws._orgKey).add(ws);

        // Acknowledge successful authentication
        try {
          ws.send(JSON.stringify({
            type: 'AUTH_SUCCESS',
            orgKey: ws._orgKey,
            userKey: ws._userKey,
            timestamp: Date.now()
          }));
        } catch (_) {}
      }
    });

    ws.on('close', () => cleanupClient(ws));
    ws.on('error', () => cleanupClient(ws));
  });

  // Start periodic heartbeat
  if (!heartbeatInterval) {
    heartbeatInterval = setInterval(() => {
      if (!wssInstance) return;
      for (const ws of wssInstance.clients) {
        if (!ws._isAlive) {
          cleanupClient(ws);
          ws.terminate();
          continue;
        }
        ws._isAlive = false;
        try {
          ws.ping();
        } catch (_) {
          cleanupClient(ws);
          ws.terminate();
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
    heartbeatInterval.unref();
  }

  return wssInstance;
}

/**
 * Broadcast an event strictly to authenticated clients of a specific organization.
 *
 * @param {string} orgKey - Target organization key (e.g. 'yashhonda')
 * @param {Object} event - Event payload to broadcast
 * @returns {number} Number of clients event was sent to
 */
function broadcastToOrg(orgKey, event = {}) {
  if (!orgKey || typeof orgKey !== 'string') return 0;
  const cleanOrgKey = orgKey.trim().toLowerCase();
  const orgSet = clientsByOrg.get(cleanOrgKey);
  if (!orgSet || orgSet.size === 0) return 0;

  const payload = JSON.stringify({
    ...event,
    orgKey: cleanOrgKey,
    timestamp: event.timestamp || Date.now()
  });

  let deliveredCount = 0;
  for (const client of orgSet) {
    if (client.readyState === WebSocket.OPEN && client._authenticated && !client._isDemo && client._orgKey === cleanOrgKey) {
      try {
        client.send(payload);
        deliveredCount++;
      } catch (err) {
        console.error('[ws-server] Client send error:', err);
      }
    }
  }

  return deliveredCount;
}

/**
 * Broadcast a coarse "something changed" event to every authenticated client.
 *
 * Used for write routes that do not (yet) emit a precise resource event, so no
 * screen can be left waiting for a manual reload. Each client re-reads only its
 * own active organization.
 *
 * @param {Object} event - Event payload to broadcast
 * @returns {number} Number of clients event was sent to
 */
function broadcastAll(event = {}) {
  const payload = JSON.stringify({
    ...event,
    timestamp: event.timestamp || Date.now()
  });

  let deliveredCount = 0;
  for (const client of wssInstance ? wssInstance.clients : []) {
    if (client.readyState === WebSocket.OPEN && client._authenticated && !client._isDemo) {
      try {
        client.send(payload);
        deliveredCount++;
      } catch (err) {
        console.error('[ws-server] Client send error:', err);
      }
    }
  }

  return deliveredCount;
}

/**
 * Get active authenticated client count for an organization.
 *
 * @param {string} [orgKey]
 * @returns {number}
 */
function getConnectedClientCount(orgKey) {
  if (orgKey) {
    const cleanOrg = orgKey.trim().toLowerCase();
    const set = clientsByOrg.get(cleanOrg);
    return set ? set.size : 0;
  }
  let total = 0;
  for (const set of clientsByOrg.values()) {
    total += set.size;
  }
  return total;
}

/**
 * Close WebSocket server and clean up all resources (used in graceful shutdowns and tests).
 *
 * @returns {Promise<void>}
 */
function closeWebSocketServer() {
  return new Promise((resolve) => {
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }

    if (wssInstance) {
      for (const ws of wssInstance.clients) {
        cleanupClient(ws);
        try { ws.terminate(); } catch (_) {}
      }
      wssInstance.close(() => {
        wssInstance = null;
        clientsByOrg.clear();
        unauthenticatedClients.clear();
        resolve();
      });
    } else {
      resolve();
    }
  });
}

module.exports = {
  initWebSocketServer,
  broadcastToOrg,
  broadcastAll,
  getConnectedClientCount,
  closeWebSocketServer
};
