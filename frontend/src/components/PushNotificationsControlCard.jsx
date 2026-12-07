import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
    const status = await getBrowserPushStatus();
    setBrowserStatus(status);

    try {
      setLoadingSubs(true);
      const res = await fetchPwaSubscribers({
        orgKey: effectiveOrgKey,
        scope: showAdminTools ? 'org' : 'own'
      });
      if (res && res.ok) {
        setVapidConfigured(res.vapidConfigured !== false);
        const list = Array.isArray(res.subscriptions) ? res.subscriptions : [];
        if (showAdminTools) {
          setOrgSubscribers(list);
          const ownCount = currentUser && currentUser.userKey
            ? list.filter((s) => s.userKey === currentUser.userKey).length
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
      setLoadingSubs(false);
    }
  }, [effectiveOrgKey, showAdminTools, currentUser]);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const handleEnable = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await enableBrowserPushNotifications({
        orgKey: effectiveOrgKey,
        skipSundays
      });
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
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await disableBrowserPushNotifications({ orgKey: effectiveOrgKey });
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
    } finally {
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
        setFeedback({
          type: 'success',
          text: `Announcement sent to ${res.sent} of ${res.attempted} subscribed device(s)${res.cleanedUp ? ` (${res.cleanedUp} expired cleaned up)` : ''}.`
        });
        setAnnounceTitle('');
        setAnnounceBody('');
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

  // Translucent dark/red glass variant used inside the Employee Portal Today Hero card
  if (variant === 'glass') {
    const isSubscribedHere = browserStatus.subscribed && browserStatus.permission === 'granted';
    return (
      <div
        id="ess-push-notification-card"
        className="w-full p-4 rounded-2xl bg-white/10 backdrop-blur-md border border-white/25 text-white space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <i className={`fa-solid ${isSubscribedHere ? 'fa-bell text-emerald-300' : 'fa-bell-slash text-white/80'} text-sm`}></i>
            </span>
            <div className="min-w-0">
              <div className="text-xs font-extrabold tracking-wide uppercase">
                Punch Alerts (Web Push)
              </div>
              <div className="text-[11px] text-white/75 truncate">
                {isSubscribedHere
                  ? `Active on this device • ${ownDevicesCount || 1} device(s) linked`
                  : permissionLabel}
              </div>
            </div>
          </div>

          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 ${
            isSubscribedHere
              ? 'bg-emerald-400/25 text-emerald-200 border border-emerald-300/40'
              : browserStatus.permission === 'denied'
                ? 'bg-red-500/30 text-red-100 border border-red-300/40'
                : 'bg-white/15 text-white/90 border border-white/25'
          }`}>
            {isSubscribedHere ? 'Enabled' : (browserStatus.permission === 'denied' ? 'Blocked' : 'Off')}
          </span>
        </div>

        {browserStatus.needsIosInstall && (
          <div className="text-[11px] leading-relaxed bg-amber-400/20 border border-amber-300/40 text-amber-100 rounded-xl px-3 py-2">
            On iPhone/iPad: tap <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong> and open the installed app to receive punch alerts.
          </div>
        )}

        {!vapidConfigured && (
          <div className="text-[11px] bg-white/10 border border-white/20 text-white/80 rounded-xl px-3 py-2">
            Server push keys are pending configuration.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-white/85 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={skipSundays}
              onChange={(e) => setSkipSundays(e.target.checked)}
              className="rounded border-white/40 accent-emerald-400"
            />
            <span>Skip Sunday reminders</span>
          </label>

          {isSubscribedHere ? (
            <button
              type="button"
              id="ess-btn-disable-push"
              onClick={handleDisable}
              disabled={busy}
              className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/30 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
            >
              <i className="fa-solid fa-bell-slash text-[11px]"></i>
              <span>{busy ? 'Updating...' : 'Disable Notifications'}</span>
            </button>
          ) : (
            <button
              type="button"
              id="ess-btn-enable-push"
              onClick={handleEnable}
              disabled={busy || !browserStatus.hasApis || browserStatus.needsIosInstall || !vapidConfigured}
              className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 text-xs font-extrabold shadow-md transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
            >
              <i className="fa-solid fa-bell text-rose-600 text-[11px]"></i>
              <span>{busy ? 'Enabling...' : 'Enable Notifications'}</span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            className={`text-[11px] font-medium rounded-xl px-3 py-2 border ${
              feedback.type === 'error'
                ? 'bg-red-950/60 border-red-300/40 text-red-100'
                : feedback.type === 'success'
                  ? 'bg-emerald-950/50 border-emerald-300/40 text-emerald-100'
                  : 'bg-white/15 border-white/25 text-white'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>
    );
  }

  // Standard Setup Hub / Admin Card Variant
  const isSubscribedHere = browserStatus.subscribed && browserStatus.permission === 'granted';
  return (
    <div
      id="pwa-push-admin-card"
      className="bg-white dark:bg-[#111111] border border-slate-200/80 dark:border-white/10 rounded-2xl p-6 shadow-sm space-y-5"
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

        <div className="flex items-center gap-2">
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
      <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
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
              className="rounded border-slate-300 accent-rose-600"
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
              className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-white/10 hover:bg-slate-300 dark:hover:bg-white/20 text-slate-800 dark:text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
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
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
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
              className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 text-xs font-bold transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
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
        <div className="space-y-4 pt-2 border-t border-slate-200/70 dark:border-white/10">
          <div className="flex items-center justify-between">
            <h5 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Send Push Announcement
            </h5>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSubscribersList((v) => !v)}
                className="text-xs font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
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

          <form onSubmit={handleSendAnnouncement} className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-4">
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
              <div className="md:col-span-4">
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
              <div className="md:col-span-4">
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
              <div className="md:col-span-4">
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  Employee Key / Staff Member
                </label>
                <select
                  value={targetEmpKey}
                  onChange={(e) => setTargetEmpKey(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-800 dark:text-white"
                >
                  <option value="">Select employee...</option>
                  {employees.map((e) => {
                    const key = e.empKey || e.id || '';
                    if (!key) return null;
                    return (
                      <option key={key} value={key}>
                        {e.name} ({e.punc || key})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div className={targetType === 'all' ? 'md:col-span-8' : 'md:col-span-4'}>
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

            <div className="md:col-span-9">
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

            <div className="md:col-span-3 flex items-end">
              <button
                type="submit"
                disabled={sendingPush || !vapidConfigured}
                className="w-full py-2 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <i className="fa-solid fa-bullhorn text-[11px]"></i>
                <span>{sendingPush ? 'Sending...' : 'Send Announcement'}</span>
              </button>
            </div>
          </form>

          {showSubscribersList && (
            <div className="max-h-56 overflow-y-auto custom-scrollbar rounded-xl border border-slate-200/80 dark:border-white/10 divide-y divide-slate-100 dark:divide-white/5">
              {orgSubscribers.length === 0 ? (
                <div className="p-4 text-xs text-slate-400 italic text-center">
                  No browsers/devices have enabled push notifications yet.
                </div>
              ) : (
                orgSubscribers.map((sub) => (
                  <div key={sub.subKey} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 dark:text-slate-200 truncate">
                        {sub.userName || sub.userKey}
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          {sub.role}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {sub.deviceLabel} {sub.dept ? `• ${sub.dept}` : ''} {sub.loc ? `• ${sub.loc}` : ''}
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono shrink-0">
                      {sub.updatedAt ? new Date(sub.updatedAt).toLocaleDateString() : 'Active'}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
