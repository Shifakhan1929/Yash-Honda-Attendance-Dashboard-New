import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { friendlyLocName } from '../../utils/constants';
import {
  fetchPwaSubscribers,
  sendPwaNotification,
  unsubscribePwaDevice,
  fetchNotificationCentre,
  saveNotificationCentre,
  triggerNotificationCriterion
} from '../../api/apiClient';
import {
  getBrowserPushStatus,
  enableBrowserPushNotifications
} from '../../utils/pwaPushClient';

const DEFAULT_SETTINGS = {
  criteria: {
    lateArrival: { enabled: true },
    lateStreak: { enabled: true, threshold: 3 },
    absentToday: { enabled: false },
    earlyLogout: { enabled: false },
    halfDay: { enabled: true }
  },
  adminAlerts: {
    whatsappDisconnected: false,
    attendanceUploaded: true,
    lockWarning: true
  },
  schedule: {
    triggerMode: 'after_update_delay',
    delayMinutes: 10,
    scheduledTimeIst: '20:30',
    skipSundaysHolidays: false,
    quietHoursEnabled: true,
    quietStartIst: '21:00',
    quietEndIst: '08:00'
  }
};

const CRITERIA_ROWS = [
  {
    key: 'lateArrival',
    number: '1',
    title: 'Late Arrival (Daily)',
    badge: 'Employee',
    badgeClass: 'bg-amber-100 text-amber-800 border border-amber-200',
    desc: 'Notifies the employee immediately when marked Late (L) for the day.'
  },
  {
    key: 'lateStreak',
    number: '2',
    title: 'Late Arrival Streak',
    badge: 'Employee + Admins',
    badgeClass: 'bg-rose-100 text-rose-700 border border-rose-200',
    isStreak: true
  },
  {
    key: 'absentToday',
    number: '3',
    title: 'Marked Absent Today',
    badge: 'Employee',
    badgeClass: 'bg-indigo-50 text-indigo-700 border border-indigo-200',
    desc: 'Alerts employees marked Absent (A) on the active day.'
  },
  {
    key: 'earlyLogout',
    number: '4',
    title: 'Early Logout',
    badge: 'Employee',
    badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
    desc: 'Notifies employees when clock-out is recorded before shift end.'
  },
  {
    key: 'halfDay',
    number: '5',
    title: 'Half Day (HD)',
    badge: 'Employee',
    badgeClass: 'bg-sky-100 text-sky-700 border border-sky-200',
    desc: 'Alerts employees when their attendance for the day is marked as Half Day.'
  }
];

const TAP_PAGE_OPTIONS = [
  { value: '/?view=home', label: 'Dashboard Home' },
  { value: '/?view=emp', label: 'Employee Portal / Punch Card' },
  { value: '/?view=attendance', label: 'Attendance Register' },
  { value: '/?view=ceo', label: 'CEO Executive Overview' },
  { value: '/?view=rules', label: 'Setup Rules' }
];

function formatLogTimestamp(iso) {
  if (!iso) return '';
  try {
    const dt = new Date(iso);
    if (isNaN(dt.getTime())) return String(iso);
    return dt.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return String(iso);
  }
}

export default function NotificationCentreTab() {
  const { currentOrgKey, allRosterEmployees, activeDepartments } = useOrgStore();
  const { currentUser } = useAuth();
  const { toast } = useModal();

  const orgKey = (currentUser && currentUser.orgKey) || currentOrgKey || 'yashhonda';

  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [subscribers, setSubscribers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [vapidConfigured, setVapidConfigured] = useState(true);
  const [browserStatus, setBrowserStatus] = useState({
    supported: true,
    permission: 'default',
    subscribed: false,
    needsIosInstall: false
  });

  const [loading, setLoading] = useState(true);
  const [refreshingSubs, setRefreshingSubs] = useState(false);
  const [showDevicesDrawer, setShowDevicesDrawer] = useState(false);
  const [enablingDevice, setEnablingDevice] = useState(false);

  const [savingRules, setSavingRules] = useState(false);
  const [savingTrigger, setSavingTrigger] = useState(false);
  const [sendingCritKey, setSendingCritKey] = useState(null);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  // Announcements / Broadcasts form
  const [targetType, setTargetType] = useState('all');
  const [targetRole, setTargetRole] = useState('Employee');
  const [targetDept, setTargetDept] = useState('');
  const [targetLocation, setTargetLocation] = useState('');
  const [targetEmpKey, setTargetEmpKey] = useState('');
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [openPageUrl, setOpenPageUrl] = useState('/?view=home');
  const [highPriority, setHighPriority] = useState(false);

  const roster = useMemo(
    () => (typeof allRosterEmployees === 'function' ? allRosterEmployees() : []),
    [allRosterEmployees]
  );

  const activeRoster = useMemo(
    () => roster.filter((e) => e && e.isActive !== false && !e.terminated && String(e.status || 'active').toLowerCase() !== 'inactive'),
    [roster]
  );

  const departmentOptions = useMemo(() => {
    const set = new Set();
    for (const d of (activeDepartments || [])) {
      const name = typeof d === 'string' ? d : (d && (d.name || d.deptName));
      if (name && String(name).trim()) set.add(String(name).trim());
    }
    for (const e of activeRoster) {
      if (e.dept && String(e.dept).trim()) set.add(String(e.dept).trim());
    }
    for (const s of subscribers) {
      if (s.dept && String(s.dept).trim()) set.add(String(s.dept).trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeDepartments, activeRoster, subscribers]);

  const locationOptions = useMemo(() => {
    const set = new Set();
    for (const e of activeRoster) {
      if (e.loc && String(e.loc).trim()) set.add(String(e.loc).trim());
    }
    for (const s of subscribers) {
      if (s.loc && String(s.loc).trim()) set.add(String(s.loc).trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeRoster, subscribers]);

  const loadAll = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshingSubs(true);
    try {
      const [status, subRes, notifRes] = await Promise.all([
        getBrowserPushStatus(),
        fetchPwaSubscribers({ orgKey, scope: 'org' }).catch(() => null),
        fetchNotificationCentre(orgKey).catch(() => null)
      ]);
      setBrowserStatus(status);
      if (subRes && subRes.ok) {
        setVapidConfigured(subRes.vapidConfigured !== false);
        setSubscribers(Array.isArray(subRes.subscriptions) ? subRes.subscriptions : []);
      }
      if (notifRes && notifRes.ok) {
        if (notifRes.settings) setSettings(notifRes.settings);
        if (Array.isArray(notifRes.logs)) setLogs(notifRes.logs);
      }
    } finally {
      setLoading(false);
      setRefreshingSubs(false);
    }
  }, [orgKey]);

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  const toggleCriterion = (key) => {
    setSettings((prev) => ({
      ...prev,
      criteria: {
        ...prev.criteria,
        [key]: {
          ...(prev.criteria[key] || {}),
          enabled: !(prev.criteria[key] && prev.criteria[key].enabled)
        }
      }
    }));
  };

  const updateStreakThreshold = (val) => {
    const num = val === '' ? '' : Math.max(2, Math.min(31, Number(val) || 3));
    setSettings((prev) => ({
      ...prev,
      criteria: {
        ...prev.criteria,
        lateStreak: {
          ...(prev.criteria.lateStreak || { enabled: true }),
          threshold: num
        }
      }
    }));
  };

  const toggleAdminAlert = (key) => {
    if (key === 'whatsappDisconnected') return; // WhatsApp automation currently paused
    setSettings((prev) => ({
      ...prev,
      adminAlerts: {
        ...prev.adminAlerts,
        [key]: !prev.adminAlerts[key]
      }
    }));
  };

  const updateScheduleField = (field, value) => {
    setSettings((prev) => ({
      ...prev,
      schedule: {
        ...prev.schedule,
        [field]: value
      }
    }));
  };

  const handleSaveRules = async () => {
    setSavingRules(true);
    try {
      const cleanCriteria = {
        ...settings.criteria,
        lateStreak: {
          enabled: Boolean(settings.criteria.lateStreak?.enabled),
          threshold: Math.max(2, Math.min(31, Number(settings.criteria.lateStreak?.threshold) || 3))
        }
      };
      const res = await saveNotificationCentre({
        orgKey,
        criteria: cleanCriteria,
        adminAlerts: {
          whatsappDisconnected: false,
          attendanceUploaded: Boolean(settings.adminAlerts.attendanceUploaded),
          lockWarning: Boolean(settings.adminAlerts.lockWarning)
        }
      });
      if (res && res.ok) {
        if (res.settings) setSettings(res.settings);
        toast('Notification criteria & admin alerts saved.', 'success');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to save rules.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to save rules.', 'error');
    } finally {
      setSavingRules(false);
    }
  };

  const handleSaveTrigger = async () => {
    setSavingTrigger(true);
    try {
      const res = await saveNotificationCentre({
        orgKey,
        schedule: {
          ...settings.schedule,
          delayMinutes: Math.max(0, Math.min(720, Number(settings.schedule.delayMinutes) || 0))
        }
      });
      if (res && res.ok) {
        if (res.settings) setSettings(res.settings);
        toast('Trigger timing & delivery schedule saved.', 'success');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to save trigger schedule.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to save trigger schedule.', 'error');
    } finally {
      setSavingTrigger(false);
    }
  };

  const handleSendCriterionNow = async (criterion) => {
    setSendingCritKey(criterion);
    try {
      const res = await triggerNotificationCriterion({ orgKey, criterion });
      if (res && res.ok) {
        if (Array.isArray(res.logs)) setLogs(res.logs);
        toast(res.message || `Evaluated rule (${res.sent || 0} pushed).`, res.sent > 0 ? 'success' : 'info');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to send rule alert.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to send rule alert.', 'error');
    } finally {
      setSendingCritKey(null);
    }
  };

  const handleSendBroadcast = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const title = broadcastTitle.trim();
    const body = broadcastBody.trim();
    if (!title || !body) {
      toast('Please enter both Notification Title and Message.', 'error');
      return;
    }
    if (targetType === 'role' && !targetRole) {
      toast('Please choose a target role.', 'error');
      return;
    }
    if (targetType === 'dept' && !targetDept) {
      toast('Please choose a department.', 'error');
      return;
    }
    if (targetType === 'location' && !targetLocation) {
      toast('Please choose a location / branch.', 'error');
      return;
    }
    if (targetType === 'employee' && !targetEmpKey) {
      toast('Please choose an employee.', 'error');
      return;
    }

    setSendingBroadcast(true);
    try {
      const res = await sendPwaNotification({
        orgKey,
        targetType,
        targetRole: targetType === 'role' ? targetRole : undefined,
        targetDept: targetType === 'dept' ? targetDept : undefined,
        targetLocation: targetType === 'location' ? targetLocation : undefined,
        targetEmpKey: targetType === 'employee' ? targetEmpKey : undefined,
        title,
        body,
        url: openPageUrl,
        requireInteraction: highPriority,
        respectSkipSundays: Boolean(settings.schedule.skipSundaysHolidays)
      });

      if (res && res.ok) {
        if (res.attempted === 0) {
          toast(res.message || 'No subscribed devices matched this audience.', 'info');
        } else {
          toast(`Background Push dispatched to ${res.sent} of ${res.attempted} subscribed device(s).`, 'success');
          setBroadcastTitle('');
          setBroadcastBody('');
        }
        await loadAll(false);
      } else {
        toast((res && (res.error || res.message)) || 'Failed to send background push.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to send background push.', 'error');
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleEnableThisDevice = async () => {
    setEnablingDevice(true);
    try {
      await enableBrowserPushNotifications({ orgKey, skipSundays: Boolean(settings.schedule.skipSundaysHolidays) });
      toast('Background Web Push enabled on this device.', 'success');
      await loadAll(false);
    } catch (err) {
      toast(err.message || 'Could not enable Web Push on this browser.', 'error');
    } finally {
      setEnablingDevice(false);
    }
  };

  const handleRemoveSubscriber = async (subKey) => {
    try {
      const res = await unsubscribePwaDevice({ orgKey, subKey });
      if (res && res.ok) {
        toast('Device subscription removed.', 'info');
        await loadAll(false);
      }
    } catch (err) {
      toast(err.message || 'Failed to remove subscriber.', 'error');
    }
  };

  return (
    <div
      id="admin-pane-notification-centre"
      className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-4 md:p-6 bg-[#f7f7fb]"
    >
      <div className="max-w-7xl mx-auto w-full space-y-5 pb-16">

        {/* TOP HEADER BANNER */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 md:p-5">
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200/80 shadow-xs flex items-center justify-center text-indigo-600 shrink-0">
                <i className="fa-solid fa-bell text-lg"></i>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-base md:text-lg font-bold text-slate-900 tracking-tight">
                    PWA Background Push & Notification Center
                  </h2>
                  {vapidConfigured ? (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase bg-emerald-100 text-emerald-700">
                      BACKGROUND PUSH READY
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase bg-amber-100 text-amber-800">
                      VAPID KEYS MISSING
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Send background Web Push alerts (even when the app is closed) to all users, departments, locations, Admins, or specific employees.
                </p>

                <div className="flex flex-wrap items-center gap-2.5 mt-3">
                  <button
                    type="button"
                    onClick={() => setShowDevicesDrawer((prev) => !prev)}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#f5f4fb] hover:bg-[#eceaf8] border border-indigo-100 text-left transition-colors"
                  >
                    <i className="fa-solid fa-mobile-screen-button text-slate-500 text-xs"></i>
                    <div className="leading-tight">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                        SUBSCRIBED DEVICES
                      </div>
                      <div className="text-xs font-extrabold text-slate-900">
                        {loading ? '...' : subscribers.length}
                      </div>
                    </div>
                  </button>

                  <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-xs font-semibold">
                    <i className="fa-solid fa-circle-check text-emerald-600"></i>
                    <span>PWA Push: Mandatory Default ON</span>
                  </div>

                  {browserStatus.supported && !browserStatus.subscribed && !browserStatus.needsIosInstall && (
                    <button
                      type="button"
                      disabled={enablingDevice}
                      onClick={handleEnableThisDevice}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-semibold transition-colors disabled:opacity-60"
                    >
                      <i className="fa-solid fa-plus-circle"></i>
                      <span>{enablingDevice ? 'Subscribing...' : 'Enable On This Browser'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {showDevicesDrawer && (
            <div className="mt-4 pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Active Registered PWA Subscriptions ({subscribers.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowDevicesDrawer(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-700"
                >
                  Close
                </button>
              </div>
              {subscribers.length === 0 ? (
                <div className="text-xs text-slate-500 py-2">
                  No browsers or mobile devices have subscribed yet. Staff can click Enable Notifications in Employee Portal or Admin Panel.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                  {subscribers.map((sub) => (
                    <div
                      key={sub.subKey}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 truncate">
                          {sub.userName || sub.userKey}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {[sub.role, sub.dept, sub.loc ? friendlyLocName(sub.loc) : null].filter(Boolean).join(' • ') || 'Subscriber'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveSubscriber(sub.subKey)}
                        title="Remove subscription"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
                      >
                        <i className="fa-solid fa-trash-can text-xs"></i>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* MAIN 2-COLUMN WORKSPACE */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">

          {/* LEFT COLUMN (7/12): Predefined Criteria + Trigger Timing */}
          <div className="lg:col-span-7 space-y-5">

            {/* CARD 1: PREDEFINED NOTIFICATION CRITERIA */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 md:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-sm md:text-base font-bold text-slate-900">
                    Predefined Notification Criteria
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Separate controls for Late Arrival, Late Streak, Absent, Early Logout, Half Day &amp; Admin-only System Alerts
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingRules}
                  onClick={handleSaveRules}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors disabled:opacity-60 shrink-0"
                >
                  {savingRules ? 'Saving...' : 'Save Rules'}
                </button>
              </div>

              {/* 5 AUTOMATIC ATTENDANCE CRITERIA */}
              <div className="space-y-2.5">
                {CRITERIA_ROWS.map((row) => {
                  const cfg = settings.criteria[row.key] || { enabled: false };
                  const isBusy = sendingCritKey === row.key;
                  return (
                    <div
                      key={row.key}
                      className="rounded-xl bg-[#f7f7fb] border border-slate-200/80 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs md:text-[13px] font-bold text-slate-900">
                            {row.number}. {row.title}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${row.badgeClass}`}>
                            {row.badge}
                          </span>
                        </div>
                        {row.isStreak ? (
                          <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-1.5">
                            <span>Fires when an employee hits</span>
                            <input
                              type="number"
                              min={2}
                              max={31}
                              value={settings.criteria.lateStreak?.threshold ?? 3}
                              onChange={(e) => updateStreakThreshold(e.target.value)}
                              className="w-12 px-1.5 py-0.5 text-center rounded-md border border-slate-300 bg-white text-slate-900 font-bold text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                            />
                            <span>or more Late marks this month.</span>
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-500 mt-1">{row.desc}</p>
                        )}
                      </div>

                      <div className="flex items-center justify-end gap-2.5 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(sendingCritKey)}
                          onClick={() => handleSendCriterionNow(row.key)}
                          className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-800 text-[11px] font-semibold transition-colors disabled:opacity-50"
                        >
                          {isBusy ? 'Sending...' : 'Send Now'}
                        </button>
                        <input
                          type="checkbox"
                          aria-label={`Allow automatic rule: ${row.title}`}
                          checked={Boolean(cfg.enabled)}
                          onChange={() => toggleCriterion(row.key)}
                          className="w-4 h-4 rounded border-slate-300 accent-indigo-600 cursor-pointer"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* ADMIN SYSTEM ALERTS BOX */}
              <div className="mt-4 rounded-xl bg-[#f3f5fc] border border-indigo-200/80 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <i className="fa-solid fa-shield-halved text-indigo-600"></i>
                    <span>Admin System Alerts (Sent to Admins Only — Not HR)</span>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-bold tracking-wider uppercase">
                    ROLE : ADMIN
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 mt-3">
                  {/* WhatsApp Disconnected: UI-only placeholder while WhatsApp automation is paused */}
                  <label
                    title="WhatsApp feature is currently paused and will be enabled later"
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white/80 border border-slate-200 text-xs font-semibold text-slate-500 cursor-not-allowed select-none"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={false}
                        disabled
                        readOnly
                        className="w-3.5 h-3.5 rounded border-slate-300 accent-slate-400"
                      />
                      <span className="truncate">WhatsApp Disconnected</span>
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[9px] font-bold uppercase text-slate-500 shrink-0">
                      Paused
                    </span>
                  </label>

                  <label className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(settings.adminAlerts.attendanceUploaded)}
                      onChange={() => toggleAdminAlert('attendanceUploaded')}
                      className="w-3.5 h-3.5 rounded border-slate-300 accent-indigo-600 cursor-pointer"
                    />
                    <span className="truncate">Attendance Uploaded</span>
                  </label>

                  <label className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(settings.adminAlerts.lockWarning)}
                      onChange={() => toggleAdminAlert('lockWarning')}
                      className="w-3.5 h-3.5 rounded border-slate-300 accent-indigo-600 cursor-pointer"
                    />
                    <span className="truncate">14-Day Lock Warning</span>
                  </label>
                </div>
              </div>
            </div>

            {/* CARD 2: TRIGGER TIMING & DELIVERY SCHEDULE */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 md:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-sm md:text-base font-bold text-slate-900">
                    Trigger Timing &amp; Delivery Schedule
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Configure when PWA alerts trigger after attendance updates (e.g. 10-minute delay)
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingTrigger}
                  onClick={handleSaveTrigger}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition-colors disabled:opacity-60 shrink-0"
                >
                  {savingTrigger ? 'Saving...' : 'Save Trigger'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Trigger Mode
                  </label>
                  <select
                    value={settings.schedule.triggerMode}
                    onChange={(e) => updateScheduleField('triggerMode', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  >
                    <option value="after_update_delay">After Attendance Update (Delay)</option>
                    <option value="immediate">Immediate (Real-Time)</option>
                    <option value="scheduled_time">Scheduled Daily Time</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Delay After Update (mins)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={720}
                    value={settings.schedule.delayMinutes}
                    onChange={(e) => updateScheduleField('delayMinutes', e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                  <div className="text-[10px] text-slate-400 mt-1">
                    Default: 10 mins after Late/HD update
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Scheduled Time (IST)
                  </label>
                  <input
                    type="time"
                    value={settings.schedule.scheduledTimeIst}
                    onChange={(e) => updateScheduleField('scheduledTimeIst', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">
                <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#f7f7fb] border border-slate-200/80 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.schedule.skipSundaysHolidays)}
                    onChange={(e) => updateScheduleField('skipSundaysHolidays', e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded border-slate-300 accent-indigo-600 cursor-pointer shrink-0"
                  />
                  <div className="text-xs leading-relaxed">
                    <div className="font-bold text-slate-900">Skip Sundays / Holidays</div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Unchecked by default so notifications send <strong className="text-slate-700">365 days/year</strong>. Employees &amp; admins can activate this to pause Sunday alerts.
                    </p>
                  </div>
                </label>

                <div className="p-3.5 rounded-xl bg-[#f7f7fb] border border-slate-200/80">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <span className="text-xs font-bold text-slate-900">Quiet Hours (Do Not Disturb)</span>
                    <input
                      type="checkbox"
                      aria-label="Enable Quiet Hours (Do Not Disturb)"
                      checked={Boolean(settings.schedule.quietHoursEnabled)}
                      onChange={(e) => updateScheduleField('quietHoursEnabled', e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 accent-indigo-600 cursor-pointer"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={settings.schedule.quietStartIst}
                      onChange={(e) => updateScheduleField('quietStartIst', e.target.value)}
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                    <span className="text-xs text-slate-500 font-medium">to</span>
                    <input
                      type="time"
                      value={settings.schedule.quietEndIst}
                      onChange={(e) => updateScheduleField('quietEndIst', e.target.value)}
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN (5/12): Announcements / Broadcasts + Recent Log */}
          <div className="lg:col-span-5 space-y-5">

            {/* CARD 3: ANNOUNCEMENTS / BROADCASTS */}
            <form
              onSubmit={handleSendBroadcast}
              className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 md:p-5 space-y-3.5"
            >
              <div>
                <h3 className="text-sm md:text-base font-bold text-slate-900">
                  Announcements / Broadcasts
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Deliver immediately to all or a filtered group of subscribed users
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Target Audience
                </label>
                <select
                  value={targetType}
                  onChange={(e) => setTargetType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                >
                  <option value="all">All Subscribed Users</option>
                  <option value="admins">Admins Only</option>
                  <option value="role">Specific Role</option>
                  <option value="dept">Specific Department</option>
                  <option value="location">Specific Location / Branch</option>
                  <option value="employee">Specific Employee</option>
                </select>
              </div>

              {targetType === 'role' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Select Role
                  </label>
                  <select
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-medium text-slate-900"
                  >
                    <option value="Employee">Employee</option>
                    <option value="HR">HR</option>
                    <option value="Manager">Manager</option>
                    <option value="Admin">Admin</option>
                    <option value="Owner">Owner</option>
                  </select>
                </div>
              )}

              {targetType === 'dept' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Select Department
                  </label>
                  <select
                    value={targetDept}
                    onChange={(e) => setTargetDept(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-medium text-slate-900"
                  >
                    <option value="">-- Choose Department --</option>
                    {departmentOptions.map((dept) => (
                      <option key={dept} value={dept}>{dept}</option>
                    ))}
                  </select>
                </div>
              )}

              {targetType === 'location' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Select Location / Branch
                  </label>
                  <select
                    value={targetLocation}
                    onChange={(e) => setTargetLocation(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-medium text-slate-900"
                  >
                    <option value="">-- Choose Location --</option>
                    {locationOptions.map((loc) => {
                      const friendly = friendlyLocName(loc);
                      return (
                        <option key={loc} value={loc}>
                          {friendly !== loc ? `${friendly} (${loc})` : loc}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {targetType === 'employee' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Select Employee
                  </label>
                  <select
                    value={targetEmpKey}
                    onChange={(e) => setTargetEmpKey(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-medium text-slate-900"
                  >
                    <option value="">-- Choose Employee --</option>
                    {activeRoster.map((emp) => {
                      const ek = emp.empKey || (emp.punc ? `punc_${emp.punc}` : emp.id);
                      return (
                        <option key={ek} value={ek}>
                          {emp.name} ({emp.punc || emp.empKey || ek}){emp.dept ? ` - ${emp.dept}` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Notification Title
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={broadcastTitle}
                  onChange={(e) => setBroadcastTitle(e.target.value)}
                  placeholder="e.g. Shift Reminder - Yash Honda"
                  className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Message
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={broadcastBody}
                  onChange={(e) => setBroadcastBody(e.target.value)}
                  placeholder="Enter notification message..."
                  className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-7">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Open Page on Tap
                  </label>
                  <select
                    value={openPageUrl}
                    onChange={(e) => setOpenPageUrl(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#f3f3f8] border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  >
                    {TAP_PAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>

                <label className="sm:col-span-5 flex items-center gap-2 pb-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={highPriority}
                    onChange={(e) => setHighPriority(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 accent-indigo-600 cursor-pointer shrink-0"
                  />
                  <span>High Priority (Stay on Screen)</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={sendingBroadcast}
                className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <i className="fa-solid fa-paper-plane"></i>
                <span>{sendingBroadcast ? 'Sending Background Push...' : 'Send Background Push Now'}</span>
              </button>
            </form>

            {/* CARD 4: RECENT PWA PUSH LOG */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 md:p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  RECENT PWA PUSH LOG
                </span>
                <button
                  type="button"
                  disabled={refreshingSubs}
                  onClick={() => loadAll(true)}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
                >
                  {refreshingSubs ? 'Refreshing...' : 'Refresh Subscribers'}
                </button>
              </div>

              {logs.length === 0 ? (
                <div className="text-xs text-slate-400 py-3">
                  No PWA notifications sent in this session yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar pr-1">
                  {logs.map((entry) => (
                    <div
                      key={entry.id}
                      className="p-2.5 rounded-xl bg-[#f7f7fb] border border-slate-200/80 flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 truncate">{entry.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {entry.targetSummary} • by {entry.actor} • {formatLogTimestamp(entry.createdAt)}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          entry.sent > 0
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {entry.sent}/{entry.attempted}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </div>
        </div>
      </div>
    </div>
  );
}
