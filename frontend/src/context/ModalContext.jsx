// Modal, Drawer, & Centralized Notification Context

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';

const ModalContext = createContext(null);

const DEFAULT_DURATIONS = {
  success: 3500,
  info: 4000,
  warning: 5500,
  error: 6500
};

const MAX_VISIBLE_TOASTS = 5;
const DEDUP_WINDOW_MS = 1500;

function normalizeType(type) {
  const t = String(type || 'info').trim().toLowerCase();
  if (t === 'success' || t === 'error' || t === 'warning' || t === 'info') return t;
  if (t === 'warn') return 'warning';
  if (t === 'danger' || t === 'fail') return 'error';
  return 'info';
}

export function ModalProvider({ children }) {
  const [activeModal, setActiveModal] = useState(null); // { id: 'staffOverride', payload: {...} }
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());
  const recentRef = useRef(new Map());

  const openModal = useCallback((id, payload = null) => {
    setActiveModal({ id, payload });
  }, []);

  const closeModal = useCallback(() => {
    setActiveModal(null);
  }, []);

  const dismissToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    timersRef.current.forEach(timer => clearTimeout(timer));
    timersRef.current.clear();
    setToasts([]);
  }, []);

  const toast = useCallback((message, type = 'info', duration) => {
    const text = String(message || '').trim();
    if (!text) return null;

    const normType = normalizeType(type);
    const now = Date.now();
    const dedupKey = `${normType}:${text}`;
    const lastShown = recentRef.current.get(dedupKey) || 0;
    if (now - lastShown < DEDUP_WINDOW_MS) {
      return null;
    }
    recentRef.current.set(dedupKey, now);

    // Prune old dedup entries occasionally
    if (recentRef.current.size > 40) {
      for (const [k, ts] of recentRef.current.entries()) {
        if (now - ts > 10000) recentRef.current.delete(k);
      }
    }

    const effectiveDuration =
      typeof duration === 'number' && duration >= 0
        ? duration
        : (DEFAULT_DURATIONS[normType] || 4000);

    const id = `${now}_${Math.random().toString(36).substring(2, 9)}`;

    setToasts(prev => {
      const next = [...prev, { id, message: text, type: normType, createdAt: now }];
      if (next.length > MAX_VISIBLE_TOASTS) {
        const dropped = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
        dropped.forEach(d => {
          const t = timersRef.current.get(d.id);
          if (t) {
            clearTimeout(t);
            timersRef.current.delete(d.id);
          }
        });
        return next.slice(next.length - MAX_VISIBLE_TOASTS);
      }
      return next;
    });

    if (effectiveDuration > 0) {
      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        setToasts(prev => prev.filter(t => t.id !== id));
      }, effectiveDuration);
      timersRef.current.set(id, timer);
    }

    return id;
  }, []);

  const notifySuccess = useCallback((msg, duration) => toast(msg, 'success', duration), [toast]);
  const notifyError = useCallback((msg, duration) => toast(msg, 'error', duration), [toast]);
  const notifyWarning = useCallback((msg, duration) => toast(msg, 'warning', duration), [toast]);
  const notifyInfo = useCallback((msg, duration) => toast(msg, 'info', duration), [toast]);

  // Listen for global notification events (e.g., from non-React helpers)
  useEffect(() => {
    const handler = (e) => {
      const detail = (e && e.detail) || {};
      if (detail.message) {
        toast(detail.message, detail.type || 'info', detail.duration);
      }
    };
    window.addEventListener('yash:notify', handler);
    return () => {
      window.removeEventListener('yash:notify', handler);
      timersRef.current.forEach(timer => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, [toast]);

  return (
    <ModalContext.Provider
      value={{
        activeModal,
        openModal,
        closeModal,
        toasts,
        toast,
        dismissToast,
        clearToasts,
        notifySuccess,
        notifyError,
        notifyWarning,
        notifyInfo
      }}
    >
      {children}
    </ModalContext.Provider>
  );
}

export function useModal() {
  return useContext(ModalContext);
}
