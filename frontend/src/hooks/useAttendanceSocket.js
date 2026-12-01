/**
 * Real-Time Attendance WebSocket Hook
 *
 * Implements Master Step 5.9:
 * - Establishes a single, persistent WebSocket connection to the backend.
 * - Authenticates using RFC 7519 Bearer token post-handshake (never via URL query params).
 * - Listens for organization-scoped ATTENDANCE_UPDATED events.
 * - Triggers attendance data refresh callbacks without full page reload.
 * - Handles automatic reconnection with exponential backoff and jitter.
 * - Automatically disconnects and cleans up on unmount or session logout.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { getAuthToken } from '../api/apiClient';

const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 10000;
const PING_INTERVAL_MS = 25000;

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
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

/**
 * Custom React hook for real-time attendance update notifications.
 *
 * @param {Object} options
 * @param {boolean} [options.enabled=true] - Whether the socket should be actively connected
 * @param {string} [options.orgKey] - Active organization key for event filtering
 * @param {Function} options.onAttendanceUpdated - Callback invoked when ATTENDANCE_UPDATED is received
 * @returns {{ isConnected: boolean, isSubscribed: boolean, lastEvent: Object|null }}
 */
export function useAttendanceSocket({
  enabled = true,
  orgKey = 'yashhonda',
  onAttendanceUpdated
}) {
  const [isConnected, setIsConnected] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [lastEvent, setLastEvent] = useState(null);

  const socketRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const pingTimerRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const isUnmountedRef = useRef(false);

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
          break;

        case 'AUTH_ERROR':
          setIsSubscribed(false);
          // Token is invalid/expired - do not immediately hammer server
          cleanupSocket();
          break;

        case 'ATTENDANCE_UPDATED':
          setLastEvent(data);
          // Filter by active organization scope
          if (!data.orgKey || !activeOrgRef.current || data.orgKey.toLowerCase() === activeOrgRef.current.toLowerCase()) {
            if (typeof onUpdatedRef.current === 'function') {
              onUpdatedRef.current(data);
            }
          }
          break;

        case 'PONG':
        default:
          break;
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
    isSubscribed,
    lastEvent
  };
}
