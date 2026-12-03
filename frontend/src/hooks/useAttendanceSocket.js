/**
 * Real-Time Attendance WebSocket Hook
 *
 * Implements Master Step 5.9:
 * - Establishes a single, persistent WebSocket connection to the backend.
 * - Authenticates using RFC 7519 Bearer token post-handshake (never via URL query params).
 * - Listens for every organization-scoped resource event (attendance, shifts, employees,
 *   branches, holidays, rules, leaves, regularizations) and forwards it to the app.
 * - Triggers data refresh callbacks without full page reload.
 * - Handles automatic reconnection with exponential backoff and jitter.
 * - Automatically disconnects and cleans up on unmount or session logout.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { getAuthToken } from '../api/apiClient';

const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 10000;
const PING_INTERVAL_MS = 20000;

/**
 * Server-pushed resource events that must reach the app.
 *
 * Every backend write path broadcasts one of these; a type missing from this set is
 * silently swallowed and the matching screen stays stale until the page is reloaded.
 * Keep in sync with broadcastToOrg() call sites in backend/api.
 */
const ORG_EVENT_TYPES = new Set([
  'ATTENDANCE_UPDATED',
  'SHIFT_UPDATED',
  'EMPLOYEE_UPDATED',
  'BRANCH_UPDATED',
  'HOLIDAY_UPDATED',
  'RULES_UPDATED',
  'LEAVE_UPDATED',
  'REGULARIZATION_UPDATED',
  'DEVICE_UPDATED',
  // Coarse "any data changed" event emitted by routes without a precise event.
  'DATA_CHANGED'
]);

/**
 * Production API/WebSocket origin.
 *
 * The browser bundle is served by Vercel, but Vercel only rewrites HTTP under /api/*
 * (see frontend/vercel.json) — it cannot proxy a WebSocket upgrade. Dialing
 * wss://<vercel-host>/ws therefore answers HTTP 404 and real-time never connects.
 * The API host below is the same Lightsail box the /api/* rewrite targets and it
 * serves a valid certificate for its IP, so the socket connects directly.
 * Override with VITE_WS_URL when the backend moves to a domain.
 */
const PROD_WS_ORIGIN = 'wss://15.206.246.11';

/**
 * Determine the WebSocket endpoint URL based on environment or current browser origin.
 *
 * @returns {string} ws:// or wss:// URL
 */
function resolveWsUrl() {
  if (typeof window === 'undefined') return '';
  const envWsUrl = import.meta.env.VITE_WS_URL;
  if (envWsUrl && typeof envWsUrl === 'string' && envWsUrl.trim()) {
    const trimmed = envWsUrl.trim();
    return trimmed.endsWith('/ws') ? trimmed : `${trimmed.replace(/\/+$/, '')}/ws`;
  }
  const envApiUrl = import.meta.env.VITE_API_URL;
  if (envApiUrl && typeof envApiUrl === 'string' && /^https?:\/\//i.test(envApiUrl.trim())) {
    try {
      const parsed = new URL(envApiUrl.trim());
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${parsed.host}/ws`;
    } catch (_) {}
  }

  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '[::1]' || host === '::1';
  // Development: the backend and the Vite dev server share the same origin (proxy).
  if (isLocal) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }

  // Hosted frontend: talk to the API host directly, never through the static host.
  return `${PROD_WS_ORIGIN}/ws`;
}

/**
 * Custom React hook for real-time attendance update notifications.
 *
 * @param {Object} options
 * @param {boolean} [options.enabled=true] - Whether the socket should be actively connected
 * @param {string} [options.orgKey] - Active organization key for event filtering
 * @param {Function} options.onAttendanceUpdated - Callback invoked for every org-scoped resource event
 * @returns {{ isConnected: boolean, isSubscribed: boolean }}
 */
export function useAttendanceSocket({
  enabled = true,
  orgKey = 'yashhonda',
  onAttendanceUpdated
}) {
  const [isConnected, setIsConnected] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);

  const socketRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const pingTimerRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const isUnmountedRef = useRef(false);
  // Distinguishes the first successful handshake from a recovery handshake, so the
  // app only refetches missed events after an outage (not on every mount).
  const hasAuthOnceRef = useRef(false);

  // Keep latest callback in ref to prevent reconnect loops on re-renders
  const onUpdatedRef = useRef(onAttendanceUpdated);
  useEffect(() => {
    onUpdatedRef.current = onAttendanceUpdated;
  }, [onAttendanceUpdated]);

  const activeOrgRef = useRef(orgKey);
  useEffect(() => {
    activeOrgRef.current = orgKey;
  }, [orgKey]);

  const cleanupSocket = useCallback(() => {
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (socketRef.current) {
      try {
        socketRef.current.onopen = null;
        socketRef.current.onmessage = null;
        socketRef.current.onerror = null;
        socketRef.current.onclose = null;
        socketRef.current.close(1000, 'Normal Closure');
      } catch (_) {}
      socketRef.current = null;
    }
    setIsConnected(false);
    setIsSubscribed(false);
  }, []);

  const connect = useCallback(() => {
    if (isUnmountedRef.current) return;

    const token = getAuthToken();
    if (!token) {
      cleanupSocket();
      return;
    }

    // Prevent duplicate connections if already open or connecting
    if (socketRef.current) {
      const state = socketRef.current.readyState;
      if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) {
        return;
      }
    }

    const wsUrl = resolveWsUrl();
    if (!wsUrl) return;

    let ws;
    try {
      ws = new WebSocket(wsUrl);
      socketRef.current = ws;
    } catch (err) {
      console.warn('[useAttendanceSocket] WebSocket constructor failed:', err);
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      if (isUnmountedRef.current) {
        ws.close(1000);
        return;
      }
      setIsConnected(true);
      reconnectAttemptsRef.current = 0;

      // 1. Authenticate immediately via post-handshake message
      // Never send token in URL query parameters
      try {
        ws.send(JSON.stringify({
          type: 'AUTH',
          token
        }));
      } catch (sendErr) {
        console.error('[useAttendanceSocket] Failed to send AUTH message:', sendErr);
      }

      // 2. Start client-side ping heartbeat
      if (pingTimerRef.current) clearInterval(pingTimerRef.current);
      pingTimerRef.current = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'PING', timestamp: Date.now() }));
          } catch (_) {}
        }
      }, PING_INTERVAL_MS);
    };

    ws.onmessage = (event) => {
      if (isUnmountedRef.current) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }

      if (!data || typeof data !== 'object') return;

      switch (data.type) {
        case 'AUTH_SUCCESS':
          setIsSubscribed(true);
          // After a drop (laptop sleep, tunnel, phone backgrounded) anything that happened
          // while offline was never delivered — ask the app to resync once.
          if (hasAuthOnceRef.current && typeof onUpdatedRef.current === 'function') {
            onUpdatedRef.current({ type: 'SOCKET_RECONNECTED', resource: 'session' });
          }
          hasAuthOnceRef.current = true;
          return;

        case 'AUTH_ERROR':
          setIsSubscribed(false);
          // Token is invalid/expired - do not immediately hammer server
          cleanupSocket();
          return;

        case 'PONG':
          return;

        default:
          break;
      }

      // Any org-scoped resource event (attendance, shifts, employees, branches, holidays,
      // rules, leaves, regularizations) refreshes its own slice of the app in place.
      if (ORG_EVENT_TYPES.has(data.type)) {
        if (!data.orgKey || !activeOrgRef.current || data.orgKey.toLowerCase() === activeOrgRef.current.toLowerCase()) {
          if (typeof onUpdatedRef.current === 'function') {
            onUpdatedRef.current(data);
          }
        }
      }
    };

    ws.onerror = (err) => {
      // Browsers don't expose error details on Event; handled in onclose
    };

    ws.onclose = (closeEvent) => {
      if (isUnmountedRef.current) return;
      setIsConnected(false);
      setIsSubscribed(false);
      socketRef.current = null;

      if (pingTimerRef.current) {
        clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }

      // Do not reconnect if connection was deliberately closed (1000) or rejected with auth failure (4001, 4003)
      if (closeEvent.code !== 1000 && closeEvent.code !== 4001 && closeEvent.code !== 4003) {
        scheduleReconnect();
      }
    };
  }, [cleanupSocket]);

  const scheduleReconnect = useCallback(() => {
    if (isUnmountedRef.current || !enabled) return;
    if (reconnectTimerRef.current) return;

    const attempts = reconnectAttemptsRef.current;
    const delay = Math.min(
      INITIAL_RECONNECT_DELAY_MS * Math.pow(1.5, attempts) + Math.random() * 500,
      MAX_RECONNECT_DELAY_MS
    );
    reconnectAttemptsRef.current += 1;

    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      connect();
    }, delay);
  }, [enabled, connect]);

  useEffect(() => {
    isUnmountedRef.current = false;

    if (enabled) {
      connect();
    } else {
      cleanupSocket();
    }

    return () => {
      isUnmountedRef.current = true;
      cleanupSocket();
    };
  }, [enabled, connect, cleanupSocket]);

  return {
    isConnected,
    isSubscribed
  };
}
