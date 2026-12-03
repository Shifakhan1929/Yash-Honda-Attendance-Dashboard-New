// Centralized, Accessible Toast Notification Host (Red & White Enterprise Theme)

import React from 'react';
import { useModal } from '../../context/ModalContext';

const VARIANT_STYLES = {
  success: {
    icon: 'fa-circle-check',
    accent: '#16A34A',
    iconBg: '#DCFCE7',
    iconColor: '#15803D',
    border: '#BBF7D0',
    label: 'Success',
    role: 'status',
    ariaLive: 'polite'
  },
  error: {
    icon: 'fa-circle-exclamation',
    accent: '#DC2626',
    iconBg: '#FEE2E2',
    iconColor: '#B91C1C',
    border: '#FECACA',
    label: 'Error',
    role: 'alert',
    ariaLive: 'assertive'
  },
  warning: {
    icon: 'fa-triangle-exclamation',
    accent: '#D97706',
    iconBg: '#FEF3C7',
    iconColor: '#B45309',
    border: '#FDE68A',
    label: 'Warning',
    role: 'alert',
    ariaLive: 'polite'
  },
  info: {
    icon: 'fa-circle-info',
    accent: '#2563EB',
    iconBg: '#DBEAFE',
    iconColor: '#1D4ED8',
    border: '#BFDBFE',
    label: 'Info',
    role: 'status',
    ariaLive: 'polite'
  }
};

export default function ToastContainer() {
  const { toasts, dismissToast } = useModal();

  if (!toasts || toasts.length === 0) return null;

  return (
    <div
      id="toast-host"
      aria-label="Notifications"
      style={{
        position: 'fixed',
        bottom: '1rem',
        right: '1rem',
        left: 'auto',
        zIndex: 10050,
        display: 'flex',
        flexDirection: 'column',
        gap: '0.625rem',
        maxWidth: '26rem',
        width: 'calc(100vw - 2rem)',
        pointerEvents: 'none'
      }}
    >
      {toasts.map(t => {
        const cfg = VARIANT_STYLES[t.type] || VARIANT_STYLES.info;
        return (
          <div
            key={t.id}
            role={cfg.role}
            aria-live={cfg.ariaLive}
            data-toast-type={t.type}
            style={{
              pointerEvents: 'auto',
              backgroundColor: '#FFFFFF',
              color: '#0F172A',
              border: `1px solid ${cfg.border}`,
              borderLeft: `4px solid ${cfg.accent}`,
              borderRadius: '0.875rem',
              padding: '0.75rem 0.875rem',
              boxShadow: '0 12px 30px -6px rgba(15, 23, 42, 0.16), 0 4px 10px -4px rgba(15, 23, 42, 0.08)',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.75rem',
              fontSize: '0.8125rem',
              lineHeight: 1.4
            }}
          >
            <div
              aria-hidden="true"
              style={{
                width: '1.75rem',
                height: '1.75rem',
                borderRadius: '0.5rem',
                backgroundColor: cfg.iconBg,
                color: cfg.iconColor,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                marginTop: '1px'
              }}
            >
              <i className={`fa-solid ${cfg.icon}`} style={{ fontSize: '0.875rem' }}></i>
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: '0.6875rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  color: cfg.iconColor,
                  marginBottom: '2px'
                }}
              >
                {cfg.label}
              </div>
              <div
                style={{
                  fontWeight: 500,
                  color: '#1E293B',
                  wordBreak: 'break-word'
                }}
              >
                {t.message}
              </div>
            </div>

            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label={`Dismiss ${cfg.label.toLowerCase()} notification`}
              title="Dismiss"
              style={{
                backgroundColor: 'transparent',
                border: 'none',
                color: '#64748B',
                cursor: 'pointer',
                padding: '0.25rem',
                borderRadius: '0.375rem',
                lineHeight: 1,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <i className="fa-solid fa-xmark" style={{ fontSize: '0.875rem' }}></i>
            </button>
          </div>
        );
      })}
    </div>
  );
}
