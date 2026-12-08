import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  fetchPwaSubscribers,
  sendPwaNotification,
  pushPwaAppUpdate
} from '../api/apiClient';
import {
  getBrowserPushStatus,
  enableBrowserPushNotifications,
  disableBrowserPushNotifications
} from '../utils/pwaPushClient';

const ADMIN_ROLES = new Set(['super_admin', 'admin', 'owner', 'ceo']);

export default function PushNotificationsControlCard({
  mode = 'employee',
  variant = 'card',
  orgKey = 'yashhonda',
  currentUser = null,
  employees = []
}) {
  const effectiveOrgKey = (currentUser && currentUser.orgKey) || orgKey || 'yashhonda';
  const roleLower = String((currentUser && currentUser.role) || '').trim().toLowerCase();
  const isAdminUser = mode === 'admin' || ADMIN_ROLES.has(roleLower);
  const showAdminTools = mode === 'admin' && isAdminUser;

  const [browserStatus, setBrowserStatus] = useState({
    supported: true,
    hasApis: true,
    isIos: false,
    isStandalone: false,
    needsIosInstall: false,
    permission: 'default',
    subscribed: false,
    endpoint: ''
  });
  const [skipSundays, setSkipSundays] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error' | 'info', text: string }
  const actionInFlightRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const currentUserKey = (currentUser && currentUser.userKey) || '';

  // Admin state
  const [orgSubscribers, setOrgSubscribers] = useState([]);
  const [ownDevicesCount, setOwnDevicesCount] = useState(0);
  const [vapidConfigured, setVapidConfigured] = useState(true);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [showSubscribersList, setShowSubscribersList] = useState(false);

  const [targetType, setTargetType] = useState('all');
  const [targetRole, setTargetRole] = useState('Employee');
  const [targetDept, setTargetDept] = useState('');
  const [targetEmpKey, setTargetEmpKey] = useState('');
  const [announceTitle, setAnnounceTitle] = useState('');
  const [announceBody, setAnnounceBody] = useState('');
  const [sendingPush, setSendingPush] = useState(false);

  const refreshStatus = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const status = await getBrowserPushStatus();
    if (seq !== refreshSeqRef.current) return;
    setBrowserStatus(status);

    try {
      setLoadingSubs(true);
      const res = await fetchPwaSubscribers({
        orgKey: effectiveOrgKey,
        scope: showAdminTools ? 'org' : 'own'
      });
      if (seq !== refreshSeqRef.current) return;
      if (res && res.ok) {
        setVapidConfigured(res.vapidConfigured !== false);
        const list = Array.isArray(res.subscriptions) ? res.subscriptions : [];
        if (showAdminTools) {
          setOrgSubscribers(list);
          const ownCount = currentUserKey
            ? list.filter((s) => s.userKey === currentUserKey).length
            : 0;
          setOwnDevicesCount(ownCount);
        } else {
          setOwnDevicesCount(list.length);
          if (list.length > 0 && typeof list[0].skipSundays === 'boolean') {
            setSkipSundays(list[0].skipSundays);
          }
        }
      }
    } catch {
      // Non-fatal: keep browser-side status visible
    } finally {
      if (seq === refreshSeqRef.current) {
        setLoadingSubs(false);
      }
    }
  }, [effectiveOrgKey, showAdminTools, currentUserKey]);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const handleEnable = async () => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const enabledStatus = await enableBrowserPushNotifications({
        orgKey: effectiveOrgKey,
        skipSundays
      });
      refreshSeqRef.current++;
      setBrowserStatus((prev) => ({ ...prev, ...enabledStatus, subscribed: true }));
      setFeedback({
        type: 'success',
        text: 'Notifications enabled! Biometric punch IN/OUT alerts will be delivered to this device.'
      });
      await refreshStatus();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.message || 'Could not enable Web Push notifications on this browser.'
      });
      await refreshStatus();
    } finally {
      actionInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const disabledStatus = await disableBrowserPushNotifications({ orgKey: effectiveOrgKey });
      refreshSeqRef.current++;
      setBrowserStatus((prev) => ({ ...prev, ...disabledStatus, subscribed: false, endpoint: '' }));
      setFeedback({
        type: 'info',
        text: 'Notifications disabled for this device.'
      });
      await refreshStatus();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.message || 'Could not disable notifications on this device.'
      });
      await refreshStatus();
    } finally {
      actionInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleSendTest = async () => {
    setSendingPush(true);
    setFeedback(null);
    try {
      const res = await sendPwaNotification({
        orgKey: effectiveOrgKey,
        isTest: true,
        targetType: 'self'
      });
      if (res && res.ok) {
        if (res.attempted === 0) {
          setFeedback({
            type: 'info',
            text: 'No active device subscription found for your account yet. Click "Enable Notifications" on this device first.'
          });
        } else {
          setFeedback({
            type: 'success',
            text: `Test notification sent (${res.sent}/${res.attempted} delivered${res.cleanedUp ? `, ${res.cleanedUp} expired removed` : ''}).`
          });
        }
      } else {
        setFeedback({ type: 'error', text: (res && res.error) || 'Failed to send test notification.' });
      }
      await refreshStatus();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to send test notification.' });
    } finally {
      setSendingPush(false);
    }
  };

  const handleSendAnnouncement = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!announceTitle.trim() || !announceBody.trim()) {
      setFeedback({ type: 'error', text: 'Please enter both a notification title and message.' });
      return;
    }

    setSendingPush(true);
    setFeedback(null);
    try {
      const res = await sendPwaNotification({
        orgKey: effectiveOrgKey,
        isTest: false,
        targetType,
        targetRole: targetType === 'role' ? targetRole : undefined,
        targetDept: targetType === 'dept' ? targetDept : undefined,
        targetEmpKey: targetType === 'employee' ? targetEmpKey : undefined,
        title: announceTitle.trim(),
        body: announceBody.trim(),
        url: '/'
      });
      if (res && res.ok) {
        if (res.attempted === 0) {
          setFeedback({
            type: 'info',
            text: res.message || 'No active notification device found for the selected recipient. They must open Employee Portal and tap "Enable Punch Alerts" first.'
          });
        } else {
          setFeedback({
            type: 'success',
            text: `Announcement sent to ${res.sent} of ${res.attempted} subscribed device(s)${res.cleanedUp ? ` (${res.cleanedUp} expired cleaned up)` : ''}. Ensure browser/OS notification banners (not Do Not Disturb) are enabled on that device.`
          });
          setAnnounceTitle('');
          setAnnounceBody('');
        }
      } else {
        setFeedback({ type: 'error', text: (res && res.error) || 'Failed to send announcement.' });
      }
      await refreshStatus();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to send announcement.' });
    } finally {
      setSendingPush(false);
    }
  };

  const handleDirectPingUser = async (sub) => {
    if (!sub || !sub.userKey) return;
    setSendingPush(true);
    setFeedback(null);
    try {
      const res = await sendPwaNotification({
        orgKey: effectiveOrgKey,
        isTest: true,
        targetType: 'user',
        targetUserKey: sub.userKey,
        title: 'Direct Test — Yash Honda Attendance',
        body: `Test notification for ${sub.userName || sub.userKey} (${sub.deviceLabel}).`
      });
      if (res && res.ok && res.sent > 0) {
        setFeedback({
          type: 'success',
          text: `Ping sent to ${sub.userName || sub.userKey} (${res.sent}/${res.attempted} delivered).`
        });
      } else {
        setFeedback({
          type: 'info',
          text: (res && res.error) || `Could not deliver ping (${res?.sent || 0}/${res?.attempted || 0} sent; ${res?.cleanedUp || 0} expired cleaned up).`
        });
      }
      await refreshStatus();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to send direct test ping.' });
    } finally {
      setSendingPush(false);
    }
  };

  const handlePushAppUpdate = async () => {
    setSendingPush(true);
    setFeedback(null);
    try {
      const res = await pushPwaAppUpdate({ orgKey: effectiveOrgKey, notifyPush: false });
      setFeedback({
        type: 'success',
        text: `App update signal v${res?.version || ''} published to connected browsers.`
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to trigger update signal.' });
    } finally {
      setSendingPush(false);
    }
  };

  const subscribedEmpKeysSet = useMemo(() => {
    const s = new Set();
    orgSubscribers.forEach((sub) => {
      if (sub.empKey) s.add(String(sub.empKey));
    });
    return s;
  }, [orgSubscribers]);

  const sortedEmployeeOptions = useMemo(() => {
    const mapped = (employees || [])
      .map((e) => {
        const key = String(e.empKey || e.id || '').trim();
        if (!key) return null;
        return {
          key,
          labelName: e.name || key,
          punc: e.punc || key,
          isSubscribed: subscribedEmpKeysSet.has(key)
        };
      })
      .filter(Boolean);
    mapped.sort((a, b) => {
      if (a.isSubscribed !== b.isSubscribed) return a.isSubscribed ? -1 : 1;
      return a.labelName.localeCompare(b.labelName);
    });
    return mapped;
  }, [employees, subscribedEmpKeysSet]);

  const deptOptions = useMemo(() => {
    const set = new Set();
    orgSubscribers.forEach((s) => { if (s.dept) set.add(s.dept); });
    (employees || []).forEach((e) => { if (e._deptName || e.dept) set.add(e._deptName || e.dept); });
    return Array.from(set).sort();
  }, [orgSubscribers, employees]);

  const permissionLabel = useMemo(() => {
    if (browserStatus.needsIosInstall) return 'Install PWA Required (iOS)';
    if (!browserStatus.hasApis) return 'Not Supported';
    if (browserStatus.permission === 'granted') return 'Permission Granted';
    if (browserStatus.permission === 'denied') return 'Blocked in Browser';
    return 'Not Requested Yet';
  }, [browserStatus]);

  const isSubscribedHere = browserStatus.subscribed && browserStatus.permission === 'granted';

  // Compact single-row pill button for the Employee Portal screen (replaces full card box)
  if (variant === 'compact' || variant === 'glass') {
    const toggleDisabled = busy || (!isSubscribedHere && (!browserStatus.hasApis || browserStatus.needsIosInstall || !vapidConfigured));
    return (
      <div id="ess-push-notification-card" className="w-full space-y-2">
        <button
          type="button"
          id={isSubscribedHere ? 'ess-btn-disable-push' : 'ess-btn-enable-push'}
          onClick={isSubscribedHere ? handleDisable : handleEnable}
          disabled={toggleDisabled}
          style={{
            backgroundColor: isSubscribedHere ? 'rgba(16, 185, 129, 0.16)' : 'rgba(255, 255, 255, 0.14)',
            border: isSubscribedHere ? '1px solid rgba(110, 231, 183, 0.45)' : '1px solid rgba(255, 255, 255, 0.3)',
            opacity: toggleDisabled ? 0.55 : 1
          }}
          className="w-full py-3 px-5 rounded-2xl text-white text-sm font-bold tracking-wide backdrop-blur-md shadow-md transition-all flex items-center justify-between gap-3 cursor-pointer"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <i className={`fa-solid ${isSubscribedHere ? 'fa-bell text-emerald-300' : 'fa-bell-slash text-white'} text-sm shrink-0`}></i>
            <span className="truncate">
              {busy
                ? 'Updating Alerts...'
                : (isSubscribedHere ? 'Punch Alerts Active' : 'Enable Punch Alerts')}
            </span>
          </span>

          <span
            style={{
              backgroundColor: isSubscribedHere ? 'rgba(255, 255, 255, 0.18)' : '#FFFFFF',
              color: isSubscribedHere ? '#FFFFFF' : '#0F172A'
            }}
            className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold uppercase tracking-wider shrink-0"
          >
            {isSubscribedHere
              ? 'Turn Off'
              : (browserStatus.permission === 'denied' ? 'Blocked' : 'Turn On')}
          </span>
        </button>

        {browserStatus.needsIosInstall && (
          <div
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.22)',
              border: '1px solid rgba(252, 211, 77, 0.45)',
              color: '#FEF3C7'
            }}
            className="text-[11px] leading-relaxed rounded-xl px-3 py-2 text-left"
          >
            On iPhone/iPad: tap <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong> and open the installed app to receive punch alerts.
          </div>
        )}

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

  // Standard Admin Portal Card (uses precompiled-safe layout classes + inline styles)
  return (
    <div
      id="pwa-push-admin-card"
      style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl p-6 shadow-sm"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <i className="fa-solid fa-bell text-rose-600"></i>
            <span>PWA Web Push Notifications</span>
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Real-time browser &amp; mobile PWA alerts for employee biometric punches and admin announcements.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${
            isSubscribedHere
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
              : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10'
          }`}>
            {isSubscribedHere ? 'Device Active' : permissionLabel}
          </span>

          {showAdminTools && (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60">
              {loadingSubs ? '...' : `${orgSubscribers.length} Subscribed Device${orgSubscribers.length === 1 ? '' : 's'}`}
            </span>
          )}
        </div>
      </div>

      {/* Current Device Controls */}
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
            This Browser / Device
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Status: <strong>{permissionLabel}</strong> &bull; Linked devices on your user: <strong>{ownDevicesCount}</strong>
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={skipSundays}
              onChange={(e) => setSkipSundays(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Skip announcement reminders on Sundays</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isSubscribedHere ? (
            <button
              type="button"
              id="admin-btn-disable-push"
              onClick={handleDisable}
              disabled={busy}
              style={{ opacity: busy ? 0.5 : 1 }}
              className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-white/10 hover:bg-slate-300 text-slate-800 dark:text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <i className="fa-solid fa-bell-slash text-[11px]"></i>
              <span>{busy ? 'Disabling...' : 'Disable Notifications'}</span>
            </button>
          ) : (
            <button
              type="button"
              id="admin-btn-enable-push"
              onClick={handleEnable}
              disabled={busy || !browserStatus.hasApis || browserStatus.needsIosInstall || !vapidConfigured}
              style={{ opacity: (busy || !browserStatus.hasApis || browserStatus.needsIosInstall || !vapidConfigured) ? 0.5 : 1 }}
              className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold shadow-xs transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <i className="fa-solid fa-bell text-[11px]"></i>
              <span>{busy ? 'Enabling...' : 'Enable Notifications'}</span>
            </button>
          )}

          {showAdminTools && (
            <button
              type="button"
              id="admin-btn-test-push"
              onClick={handleSendTest}
              disabled={sendingPush || !vapidConfigured}
              style={{ opacity: (sendingPush || !vapidConfigured) ? 0.5 : 1 }}
              className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 text-xs font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <i className="fa-solid fa-paper-plane text-[11px]"></i>
              <span>Send Test Notification</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`text-xs font-medium rounded-xl px-4 py-2.5 border ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/50 text-red-700 dark:text-red-300'
              : feedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/50 text-blue-700 dark:text-blue-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Admin Broadcast & Subscriber Status */}
      {showAdminTools && (
        <div className="space-y-4 pt-3 border-t border-slate-200 dark:border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Send Push Announcement
            </h5>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSubscribersList((v) => !v)}
                className="text-xs font-bold text-rose-600 cursor-pointer"
              >
                {showSubscribersList ? 'Hide Registered Devices' : `View Registered Devices (${orgSubscribers.length})`}
              </button>
              <button
                type="button"
                onClick={handlePushAppUpdate}
                disabled={sendingPush}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/10 hover:bg-slate-200 text-[11px] font-bold text-slate-700 dark:text-slate-200 transition cursor-pointer"
                title="Broadcast version refresh signal to open PWA sessions"
              >
                <i className="fa-solid fa-arrows-rotate mr-1"></i>
                Signal App Update
              </button>
            </div>
          </div>

          <form onSubmit={handleSendAnnouncement} className="space-y-3">
            {/* Row 1: Audience + Conditional Filter + Title */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-4 min-w-0">
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  Audience
                </label>
                <select
                  value={targetType}
                  onChange={(e) => setTargetType(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-800 dark:text-white"
                >
                  <option value="all">All Subscribed Devices ({orgSubscribers.length})</option>
                  <option value="role">Specific Role</option>
                  <option value="dept">Specific Department</option>
                  <option value="employee">Specific Employee</option>
                </select>
              </div>

              {targetType === 'role' && (
                <div className="md:col-span-4 min-w-0">
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Role
                  </label>
                  <select
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-800 dark:text-white"
                  >
                    <option value="Employee">Employee</option>
                    <option value="Manager">Manager</option>
                    <option value="Admin">Admin</option>
                    <option value="Owner">Owner</option>
                  </select>
                </div>
              )}

              {targetType === 'dept' && (
                <div className="md:col-span-4 min-w-0">
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Department
                  </label>
                  <select
                    value={targetDept}
                    onChange={(e) => setTargetDept(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-800 dark:text-white"
                  >
                    <option value="">Select department...</option>
                    {deptOptions.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
              )}

              {targetType === 'employee' && (
                <div className="md:col-span-4 min-w-0">
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Employee Key / Staff Member
                  </label>
                  <select
                    value={targetEmpKey}
                    onChange={(e) => setTargetEmpKey(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-800 dark:text-white"
                  >
                    <option value="">Select employee...</option>
                    {sortedEmployeeOptions.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.isSubscribed ? '✓ ' : ''}{item.labelName} ({item.punc}) {item.isSubscribed ? '— Subscribed' : '— Not Subscribed'}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className={`${targetType === 'all' ? 'md:col-span-8' : 'md:col-span-4'} min-w-0`}>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  Notification Title
                </label>
                <input
                  type="text"
                  value={announceTitle}
                  onChange={(e) => setAnnounceTitle(e.target.value)}
                  placeholder="e.g., Shift Update or Important Notice"
                  maxLength={120}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* Row 2: Message input + Send Announcement button using verified md:col-span-8 / md:col-span-4 */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-8 min-w-0">
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  Message
                </label>
                <input
                  type="text"
                  value={announceBody}
                  onChange={(e) => setAnnounceBody(e.target.value)}
                  placeholder="Short message shown in notification toast..."
                  maxLength={400}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="md:col-span-4 flex items-end">
                <button
                  type="submit"
                  disabled={sendingPush || !vapidConfigured}
                  style={{ opacity: (sendingPush || !vapidConfigured) ? 0.5 : 1 }}
                  className="w-full py-2 px-5 rounded-xl bg-rose-600 text-white text-xs font-bold shadow-xs transition cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <i className="fa-solid fa-bullhorn text-[11px]"></i>
                  <span>{sendingPush ? 'Sending...' : 'Send Announcement'}</span>
                </button>
              </div>
            </div>
          </form>

          {showSubscribersList && (
            <div
              style={{ maxHeight: '14rem' }}
              className="overflow-y-auto custom-scrollbar rounded-xl border border-slate-200 dark:border-white/10 divide-y divide-slate-100 dark:divide-white/5"
            >
              {orgSubscribers.length === 0 ? (
                <div className="p-4 text-xs text-slate-400 italic text-center">
                  No browsers/devices have enabled push notifications yet.
                </div>
              ) : (
                orgSubscribers.map((sub) => (
                  <div key={sub.subKey} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2 flex-wrap">
                        <span className="truncate">{sub.userName || sub.userKey}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-[10px] font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                          {sub.role}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {sub.deviceLabel} {sub.dept ? `• ${sub.dept}` : ''} {sub.loc ? `• ${sub.loc}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDirectPingUser(sub)}
                        disabled={sendingPush || !vapidConfigured}
                        style={{ opacity: (sendingPush || !vapidConfigured) ? 0.5 : 1 }}
                        className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/50 text-[10px] font-bold text-rose-700 dark:text-rose-300 cursor-pointer whitespace-nowrap"
                        title="Send a direct test notification to this device"
                      >
                        Ping
                      </button>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {sub.updatedAt ? new Date(sub.updatedAt).toLocaleDateString() : 'Active'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`text-xs font-medium rounded-xl px-4 py-2.5 border ${
                feedback.type === 'error'
                  ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/50 text-red-700 dark:text-red-300'
                  : feedback.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                    : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/50 text-blue-700 dark:text-blue-300'
              }`}
            >
              {feedback.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
