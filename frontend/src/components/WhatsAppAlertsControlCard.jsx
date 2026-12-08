import React, { useState, useEffect, useCallback } from 'react';
import {
  fetchWhatsAppPreference,
  updateWhatsAppPreference
} from '../api/apiClient';

export default function WhatsAppAlertsControlCard({
  orgKey = 'yashhonda',
  currentUser = null,
  empPhone = ''
}) {
  const effectiveOrgKey = (currentUser && currentUser.orgKey) || orgKey || 'yashhonda';
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [hasPhone, setHasPhone] = useState(Boolean(String(empPhone || currentUser?.phone || '').replace(/\D/g, '').length >= 10));
  const [feedback, setFeedback] = useState(null);

  const loadPreference = useCallback(async () => {
    try {
      const res = await fetchWhatsAppPreference(effectiveOrgKey);
      if (res && res.ok) {
        setEnabled(res.enabled !== false);
        setHasPhone(Boolean(res.hasPhone));
      }
    } catch {
      // Keep fallback state if temporarily offline
    } finally {
      setLoading(false);
    }
  }, [effectiveOrgKey]);

  useEffect(() => {
    loadPreference();
  }, [loadPreference]);

  const handleToggle = async () => {
    if (busy) return;
    if (!hasPhone) {
      setFeedback({
        type: 'info',
        text: 'No mobile number linked to your profile. Ask HR to update your number in Employee Master.'
      });
      return;
    }

    const nextEnabled = !enabled;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await updateWhatsAppPreference({
        orgKey: effectiveOrgKey,
        enabled: nextEnabled
      });
      if (res && res.ok) {
        setEnabled(Boolean(res.enabled));
        setHasPhone(Boolean(res.hasPhone));
        setFeedback({
          type: res.enabled ? 'success' : 'info',
          text: res.message || (res.enabled
            ? 'WhatsApp attendance alerts enabled for your mobile.'
            : 'WhatsApp attendance alerts disabled for your mobile.')
        });
      } else {
        setFeedback({
          type: 'error',
          text: (res && (res.error || res.message)) || 'Could not update WhatsApp preference.'
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.message || 'Could not update WhatsApp preference.'
      });
    } finally {
      setBusy(false);
    }
  };

  const isActive = hasPhone && enabled;

  return (
    <div id="ess-whatsapp-notification-card" className="w-full space-y-2">
      <button
        type="button"
        id={isActive ? 'ess-btn-disable-whatsapp' : 'ess-btn-enable-whatsapp'}
        onClick={handleToggle}
        disabled={busy || loading}
        style={{
          backgroundColor: isActive ? 'rgba(16, 185, 129, 0.16)' : 'rgba(255, 255, 255, 0.14)',
          border: isActive ? '1px solid rgba(110, 231, 183, 0.45)' : '1px solid rgba(255, 255, 255, 0.3)',
          opacity: busy || loading ? 0.6 : 1
        }}
        className="w-full py-3 px-5 rounded-2xl text-white text-sm font-bold tracking-wide backdrop-blur-md shadow-md transition-all flex items-center justify-between gap-3 cursor-pointer"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <i className={`fa-brands fa-whatsapp ${isActive ? 'text-emerald-300' : 'text-white'} text-base shrink-0`}></i>
          <span className="truncate">
            {loading
              ? 'Checking WhatsApp...'
              : busy
                ? 'Updating WhatsApp...'
                : (!hasPhone
                    ? 'WhatsApp Alerts (No Mobile)'
                    : (isActive ? 'WhatsApp Alerts Active' : 'Enable WhatsApp Alerts'))}
          </span>
        </span>

        <span
          style={{
            backgroundColor: isActive ? 'rgba(255, 255, 255, 0.18)' : '#FFFFFF',
            color: isActive ? '#FFFFFF' : '#0F172A'
          }}
          className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold uppercase tracking-wider shrink-0"
        >
          {!hasPhone ? 'No Phone' : (isActive ? 'Turn Off' : 'Turn On')}
        </span>
      </button>

      {feedback && (
        <div
          role="status"
          style={{
            backgroundColor: feedback.type === 'error'
              ? 'rgba(127, 29, 29, 0.72)'
              : feedback.type === 'success'
                ? 'rgba(6, 78, 59, 0.65)'
                : 'rgba(15, 23, 42, 0.55)',
            border: '1px solid rgba(255, 255, 255, 0.28)',
            color: '#FFFFFF'
          }}
          className="text-[11px] font-medium rounded-xl px-3 py-2 text-left"
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
