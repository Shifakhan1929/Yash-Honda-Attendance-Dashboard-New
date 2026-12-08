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
    badgeStyle: { background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' },
    desc: 'Notifies the employee immediately when marked Late (L) for the day.'
  },
  {
    key: 'lateStreak',
    number: '2',
    title: 'Late Arrival Streak',
    badge: 'Employee + Admins',
    badgeStyle: { background: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' },
    isStreak: true
  },
  {
    key: 'absentToday',
    number: '3',
    title: 'Marked Absent Today',
    badge: 'Employee',
    badgeStyle: { background: '#FFE4E6', color: '#9F1239', border: '1px solid #FECDD3' },
    desc: 'Alerts employees marked Absent (A) on the active day.'
  },
  {
    key: 'earlyLogout',
    number: '4',
    title: 'Early Logout',
    badge: 'Employee',
    badgeStyle: { background: '#FFFFFF', color: '#991B1B', border: '1px solid #FECACA' },
    desc: 'Notifies employees when clock-out is recorded before shift end.'
  },
  {
    key: 'halfDay',
    number: '5',
    title: 'Half Day (HD)',
    badge: 'Employee',
    badgeStyle: { background: '#FEF2F2', color: '#991B1B', border: '1px solid #FCA5A5' },
    desc: 'Alerts employees when their attendance for the day is marked as Half Day.'
  }
];

const TAP_PAGE_OPTIONS = [
  { value: '/?view=home', label: 'Dashboard Home' },
  { value: '/?view=emp', label: 'Employee Portal' }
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
  const { currentOrgKey, allRosterEmployees, activeDepartments, orgBranches } = useOrgStore();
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
  const [testingDevice, setTestingDevice] = useState(false);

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

  // Support both Array (current OrgStoreContext) and function fallback
  const roster = useMemo(() => {
    if (Array.isArray(allRosterEmployees)) return allRosterEmployees;
    if (typeof allRosterEmployees === 'function') return allRosterEmployees();
    return [];
  }, [allRosterEmployees]);

  // Active employee options for "Specific Employee" dropdown (roster + any extra subscribed staff)
  const employeeSelectOptions = useMemo(() => {
    const byKey = new Map();
    for (const emp of roster) {
      if (!emp) continue;
      const isInactive = emp.isActive === false || emp.terminated === true || String(emp.status || 'active').toLowerCase() === 'inactive';
      if (isInactive) continue;
      const ek = String(emp.empKey || emp.emp_key || (emp.punc ? `punc_${emp.punc}` : emp.id) || '').trim();
      if (!ek || byKey.has(ek)) continue;
      byKey.set(ek, {
        empKey: ek,
        name: String(emp.name || ek).trim(),
        punch: String(emp.punc || emp.punch || '').trim(),
        dept: String(emp._deptName || emp.dept || emp.deptName || '').trim()
      });
    }
    for (const sub of subscribers) {
      if (!sub || !sub.empKey) continue;
      const ek = String(sub.empKey).trim();
      if (!ek || byKey.has(ek)) continue;
      byKey.set(ek, {
        empKey: ek,
        name: String(sub.userName || ek).trim(),
        punch: '',
        dept: String(sub.dept || '').trim()
      });
    }
    return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [roster, subscribers]);

  const departmentOptions = useMemo(() => {
    const set = new Set();
    for (const d of (activeDepartments || [])) {
      const name = typeof d === 'string' ? d : (d && (d.name || d.deptName));
      if (name && String(name).trim()) set.add(String(name).trim());
    }
    for (const e of roster) {
      const dName = e && (e._deptName || e.dept || e.deptName);
      if (dName && String(dName).trim()) set.add(String(dName).trim());
    }
    for (const s of subscribers) {
      if (s.dept && String(s.dept).trim()) set.add(String(s.dept).trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeDepartments, roster, subscribers]);

  const locationOptions = useMemo(() => {
    const set = new Set();
    for (const b of (orgBranches || [])) {
      const bName = typeof b === 'string' ? b : (b && (b.name || b.branch_name || b.branchName || b.code || b.branch_code));
      if (bName && String(bName).trim()) set.add(String(bName).trim());
    }
    for (const e of roster) {
      if (e && e.loc && String(e.loc).trim()) set.add(String(e.loc).trim());
    }
    for (const s of subscribers) {
      if (s.loc && String(s.loc).trim()) set.add(String(s.loc).trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [orgBranches, roster, subscribers]);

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
    if (key === 'whatsappDisconnected') return;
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
      toast('Please choose an employee from the list.', 'error');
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
          toast(`Background Push sent to ${res.sent} of ${res.attempted} subscribed device(s).`, 'success');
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
      toast('Background Web Push enabled on this browser.', 'success');
      await loadAll(false);
    } catch (err) {
      toast(err.message || 'Could not enable Web Push on this browser.', 'error');
    } finally {
      setEnablingDevice(false);
    }
  };

  const handleTestThisDevice = async () => {
    setTestingDevice(true);
    try {
      const res = await sendPwaNotification({
        orgKey,
        targetType: 'self',
        isTest: true,
        url: '/?view=home'
      });
      if (res && res.ok && res.sent > 0) {
        toast('Test Web Push sent to your subscribed device(s).', 'success');
      } else {
        toast((res && res.message) || 'No active push subscription found for your account on this device.', 'info');
      }
      await loadAll(false);
    } catch (err) {
      toast(err.message || 'Failed to send test ping.', 'error');
    } finally {
      setTestingDevice(false);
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
    <div id="admin-pane-notification-centre" className="nc-root">
      <style>{`
        .nc-root {
          flex: 1 1 auto;
          display: flex;
          flex-direction: column;
          overflow-y: auto;
          background: #fffbfb;
          padding: 18px 20px 64px;
          position: relative;
        }
        .nc-container {
          max-width: 1280px;
          width: 100%;
          margin: 0 auto;
          display: flex;
          flex-direction: column;
          gap: 18px;
        }
        .nc-card {
          background: #ffffff;
          border: 1.5px solid #fecaca;
          border-radius: 20px;
          box-shadow: 0 4px 16px rgba(220, 38, 38, 0.05);
          padding: 18px 20px;
          box-sizing: border-box;
        }
        .nc-card-accent {
          border-top: 4px solid #dc2626;
        }
        .nc-main-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 18px;
          align-items: start;
        }
        @media (min-width: 1024px) {
          .nc-main-grid {
            grid-template-columns: minmax(0, 1.38fr) minmax(0, 1fr);
          }
        }
        .nc-col-stack {
          display: flex;
          flex-direction: column;
          gap: 18px;
          min-width: 0;
        }
        .nc-card-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 14px;
          padding-bottom: 10px;
          border-bottom: 1px solid #fee2e2;
        }
        .nc-rule-list {
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .nc-rule-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          width: 100%;
          box-sizing: border-box;
          background: #fffbfb;
          border: 1px solid #fecaca;
          border-radius: 14px;
          padding: 11px 14px;
        }
        .nc-rule-info {
          flex: 1 1 auto;
          min-width: 0;
        }
        .nc-rule-actions {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 10px;
          flex-shrink: 0;
        }
        .nc-admin-box {
          margin-top: 14px;
          background: #fef2f2;
          border: 1px solid #fecaca;
          border-radius: 14px;
          padding: 13px 14px;
        }
        .nc-admin-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 10px;
          margin-top: 10px;
        }
        @media (min-width: 700px) {
          .nc-admin-grid {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
        }
        .nc-trigger-grid-3 {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 12px;
        }
        @media (min-width: 640px) {
          .nc-trigger-grid-3 {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
        }
        .nc-trigger-grid-2 {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 12px;
          margin-top: 14px;
        }
        @media (min-width: 640px) {
          .nc-trigger-grid-2 {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }
        .nc-tap-row {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 12px;
          align-items: end;
        }
        @media (min-width: 520px) {
          .nc-tap-row {
            grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
          }
        }
        .nc-input {
          width: 100%;
          box-sizing: border-box;
          background: #fffbfb;
          border: 1px solid #fecaca;
          border-radius: 10px;
          padding: 8px 11px;
          font-size: 12px;
          color: #0f172a;
          outline: none;
        }
        .nc-input:focus {
          border-color: #dc2626;
          background: #ffffff;
          box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.14);
        }
        .nc-btn-emerald {
          background: linear-gradient(135deg, #dc2626, #b91c1c);
          color: #ffffff;
          border: 1px solid #b91c1c;
          border-radius: 9px;
          padding: 6px 14px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          box-shadow: 0 2px 6px rgba(220, 38, 38, 0.22);
        }
        .nc-btn-emerald:hover { background: #b91c1c; }
        .nc-btn-indigo {
          background: linear-gradient(135deg, #dc2626, #b91c1c);
          color: #ffffff;
          border: 1px solid #b91c1c;
          border-radius: 9px;
          padding: 6px 14px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          box-shadow: 0 2px 6px rgba(220, 38, 38, 0.22);
        }
        .nc-btn-indigo:hover { background: #b91c1c; }
        .nc-btn-sendnow {
          background: #ffffff;
          color: #b91c1c;
          border: 1px solid #fecaca;
          border-radius: 8px;
          padding: 5px 11px;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
        }
        .nc-btn-sendnow:hover { background: #fef2f2; }
        .nc-btn-broadcast {
          width: 100%;
          background: linear-gradient(135deg, #dc2626, #b91c1c);
          color: #ffffff;
          border: 1px solid #b91c1c;
          border-radius: 12px;
          padding: 10px 16px;
          font-size: 12.5px;
          font-weight: 700;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          box-shadow: 0 4px 12px rgba(220, 38, 38, 0.25);
        }
        .nc-btn-broadcast:hover { background: #b91c1c; }
        .nc-btn-emerald:disabled, .nc-btn-indigo:disabled, .nc-btn-sendnow:disabled, .nc-btn-broadcast:disabled {
          opacity: 0.6;
          cursor: default;
        }
        .nc-checkbox {
          width: 16px;
          height: 16px;
          accent-color: #dc2626;
          cursor: pointer;
          flex-shrink: 0;
        }
      `}</style>

      <div className="nc-container">

        {/* TOP HEADER BANNER */}
        <div className="nc-card" style={{ paddingRight: '52px', boxShadow: '0 4px 18px rgba(220, 38, 38, 0.06)' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
            <div style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              background: '#FEF2F2',
              border: '1px solid #FECACA',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#DC2626',
              flexShrink: 0
            }}>
              <i className="fa-solid fa-bell" style={{ fontSize: '18px' }}></i>
            </div>

            <div style={{ flex: '1 1 auto', minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
                <h2 style={{ fontSize: '18px', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                  PWA Background Push &amp; Notification Center
                </h2>
                {vapidConfigured ? (
                  <span style={{
                    padding: '3px 10px',
                    borderRadius: '9999px',
                    fontSize: '10px',
                    fontWeight: 700,
                    letterSpacing: '0.05em',
                    background: '#FEF2F2',
                    border: '1px solid #FECACA',
                    color: '#B91C1C',
                    textTransform: 'uppercase'
                  }}>
                    BACKGROUND PUSH READY
                  </span>
                ) : (
                  <span style={{
                    padding: '3px 10px',
                    borderRadius: '9999px',
                    fontSize: '10px',
                    fontWeight: 700,
                    letterSpacing: '0.05em',
                    background: '#fef3c7',
                    border: '1px solid #fde68a',
                    color: '#92400e',
                    textTransform: 'uppercase'
                  }}>
                    VAPID KEYS MISSING
                  </span>
                )}
              </div>

              <p style={{ fontSize: '12px', color: '#64748b', margin: '4px 0 0' }}>
                Send background Web Push alerts (even when the app is closed) to all users, departments, locations, Admins, or specific employees.
              </p>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                <button
                  type="button"
                  onClick={() => setShowDevicesDrawer((prev) => !prev)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '6px 12px',
                    borderRadius: '10px',
                    background: '#FFF5F5',
                    border: '1px solid #FECACA',
                    cursor: 'pointer',
                    textAlign: 'left'
                  }}
                >
                  <i className="fa-solid fa-mobile-screen-button" style={{ color: '#DC2626', fontSize: '12px' }}></i>
                  <div style={{ lineHeight: 1.2 }}>
                    <div style={{ fontSize: '9px', fontWeight: 700, letterSpacing: '0.05em', color: '#991B1B', textTransform: 'uppercase' }}>
                      SUBSCRIBED DEVICES
                    </div>
                    <div style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a' }}>
                      {loading ? '...' : subscribers.length}
                    </div>
                  </div>
                </button>

                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 12px',
                  borderRadius: '10px',
                  background: '#FFFFFF',
                  border: '1px solid #FECACA',
                  color: '#991B1B',
                  fontSize: '12px',
                  fontWeight: 600
                }}>
                  <i className="fa-solid fa-circle-check" style={{ color: '#DC2626' }}></i>
                  <span>PWA Push: Mandatory Default ON</span>
                </div>

                {browserStatus.supported && !browserStatus.subscribed && !browserStatus.needsIosInstall && (
                  <button
                    type="button"
                    disabled={enablingDevice}
                    onClick={handleEnableThisDevice}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '8px 12px',
                      borderRadius: '10px',
                      background: '#DC2626',
                      border: '1px solid #B91C1C',
                      color: '#FFFFFF',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    <i className="fa-solid fa-plus-circle"></i>
                    <span>{enablingDevice ? 'Subscribing...' : 'Enable On This Browser'}</span>
                  </button>
                )}

                {browserStatus.supported && browserStatus.subscribed && (
                  <button
                    type="button"
                    disabled={testingDevice}
                    onClick={handleTestThisDevice}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '8px 12px',
                      borderRadius: '10px',
                      background: '#FFFFFF',
                      border: '1px solid #FECACA',
                      color: '#B91C1C',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    <i className="fa-solid fa-paper-plane" style={{ fontSize: '11px', color: '#DC2626' }}></i>
                    <span>{testingDevice ? 'Testing...' : 'Send Test to This Device'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {showDevicesDrawer && (
            <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid #FEE2E2' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#991B1B' }}>
                  Active Registered PWA Subscriptions ({subscribers.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowDevicesDrawer(false)}
                  style={{ fontSize: '12px', fontWeight: 600, color: '#B91C1C', background: 'transparent', border: 'none', cursor: 'pointer' }}
                >
                  Close
                </button>
              </div>
              {subscribers.length === 0 ? (
                <div style={{ fontSize: '12px', color: '#64748b', padding: '6px 0' }}>
                  No browsers or mobile devices have subscribed yet. Staff can click Enable Notifications in Employee Portal or Admin Panel.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '8px', maxHeight: '190px', overflowY: 'auto' }}>
                  {subscribers.map((sub) => (
                    <div
                      key={sub.subKey}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '8px 10px',
                        borderRadius: '10px',
                        background: '#FFFBFB',
                        border: '1px solid #FECACA',
                        fontSize: '12px'
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {sub.userName || sub.userKey}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {[sub.role, sub.dept, sub.loc ? friendlyLocName(sub.loc) : null].filter(Boolean).join(' • ') || 'Subscriber'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveSubscriber(sub.subKey)}
                        title="Remove subscription"
                        style={{ padding: '4px 6px', borderRadius: '6px', background: 'transparent', border: 'none', color: '#DC2626', cursor: 'pointer', flexShrink: 0 }}
                      >
                        <i className="fa-solid fa-trash-can" style={{ fontSize: '12px' }}></i>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* MAIN 2-COLUMN WORKSPACE */}
        <div className="nc-main-grid">

          {/* LEFT COLUMN: Predefined Criteria + Trigger Timing */}
          <div className="nc-col-stack">

            {/* CARD 1: PREDEFINED NOTIFICATION CRITERIA */}
            <div className="nc-card nc-card-accent">
              <div className="nc-card-header">
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ fontSize: '14.5px', fontWeight: 700, color: '#0f172a', margin: 0 }}>
                    Predefined Notification Criteria
                  </h3>
                  <p style={{ fontSize: '11.5px', color: '#64748b', margin: '2px 0 0' }}>
                    Separate controls for Late Arrival, Late Streak, Absent, Early Logout, Half Day &amp; Admin-only System Alerts
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingRules}
                  onClick={handleSaveRules}
                  className="nc-btn-emerald"
                >
                  {savingRules ? 'Saving...' : 'Save Rules'}
                </button>
              </div>

              <div className="nc-rule-list">
                {CRITERIA_ROWS.map((row) => {
                  const cfg = settings.criteria[row.key] || { enabled: false };
                  const isBusy = sendingCritKey === row.key;
                  return (
                    <div key={row.key} className="nc-rule-row">
                      <div className="nc-rule-info">
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#0f172a' }}>
                            {row.number}. {row.title}
                          </span>
                          <span style={{
                            ...row.badgeStyle,
                            padding: '2px 8px',
                            borderRadius: '6px',
                            fontSize: '10px',
                            fontWeight: 700
                          }}>
                            {row.badge}
                          </span>
                        </div>

                        {row.isStreak ? (
                          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px' }}>
                            <span>Fires when an employee hits</span>
                            <input
                              type="number"
                              min={2}
                              max={31}
                              placeholder="3"
                              value={settings.criteria.lateStreak?.threshold === 0 || settings.criteria.lateStreak?.threshold === '' ? '' : (settings.criteria.lateStreak?.threshold ?? 3)}
                              onChange={(e) => updateStreakThreshold(e.target.value)}
                              style={{
                                width: '44px',
                                padding: '1px 4px',
                                textAlign: 'center',
                                borderRadius: '6px',
                                border: '1px solid #fecaca',
                                background: '#ffffff',
                                color: '#0f172a',
                                fontWeight: 700,
                                fontSize: '11.5px'
                              }}
                            />
                            <span>or more Late marks this month.</span>
                          </div>
                        ) : (
                          <p style={{ fontSize: '11px', color: '#64748b', margin: '4px 0 0' }}>{row.desc}</p>
                        )}
                      </div>

                      <div className="nc-rule-actions">
                        <button
                          type="button"
                          disabled={Boolean(sendingCritKey)}
                          onClick={() => handleSendCriterionNow(row.key)}
                          className="nc-btn-sendnow"
                        >
                          {isBusy ? 'Sending...' : 'Send Now'}
                        </button>
                        <input
                          type="checkbox"
                          aria-label={`Allow automatic rule: ${row.title}`}
                          checked={Boolean(cfg.enabled)}
                          onChange={() => toggleCriterion(row.key)}
                          className="nc-checkbox"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* ADMIN SYSTEM ALERTS */}
              <div className="nc-admin-box">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                    <i className="fa-solid fa-shield-halved" style={{ color: '#DC2626' }}></i>
                    <span>Admin System Alerts (Sent to Admins Only — Not HR)</span>
                  </div>
                  <span style={{
                    background: '#DC2626',
                    color: '#ffffff',
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '10px',
                    fontWeight: 700,
                    letterSpacing: '0.04em'
                  }}>
                    ROLE : ADMIN
                  </span>
                </div>

                <div className="nc-admin-grid">
                  <label
                    title="WhatsApp feature is currently paused and will be enabled later"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '6px',
                      padding: '9px 10px',
                      borderRadius: '10px',
                      background: 'rgba(255,255,255,0.8)',
                      border: '1px solid #FECACA',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      color: '#64748b',
                      cursor: 'not-allowed'
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
                      <input type="checkbox" checked={false} disabled readOnly style={{ width: '14px', height: '14px' }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>WhatsApp Disconnected</span>
                    </span>
                    <span style={{ fontSize: '9px', fontWeight: 700, textTransform: 'uppercase', background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA', padding: '1px 5px', borderRadius: '4px', flexShrink: 0 }}>
                      Paused
                    </span>
                  </label>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '9px 10px',
                      borderRadius: '10px',
                      background: '#ffffff',
                      border: '1px solid #FECACA',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      color: '#1e293b',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(settings.adminAlerts.attendanceUploaded)}
                      onChange={() => toggleAdminAlert('attendanceUploaded')}
                      className="nc-checkbox"
                    />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Attendance Uploaded</span>
                  </label>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '9px 10px',
                      borderRadius: '10px',
                      background: '#ffffff',
                      border: '1px solid #FECACA',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      color: '#1e293b',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(settings.adminAlerts.lockWarning)}
                      onChange={() => toggleAdminAlert('lockWarning')}
                      className="nc-checkbox"
                    />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>14-Day Lock Warning</span>
                  </label>
                </div>
              </div>
            </div>

            {/* CARD 2: TRIGGER TIMING & DELIVERY SCHEDULE */}
            <div className="nc-card nc-card-accent">
              <div className="nc-card-header">
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ fontSize: '14.5px', fontWeight: 700, color: '#0f172a', margin: 0 }}>
                    Trigger Timing &amp; Delivery Schedule
                  </h3>
                  <p style={{ fontSize: '11.5px', color: '#64748b', margin: '2px 0 0' }}>
                    Configure when PWA alerts trigger after attendance updates (e.g. 10-minute delay)
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingTrigger}
                  onClick={handleSaveTrigger}
                  className="nc-btn-indigo"
                >
                  {savingTrigger ? 'Saving...' : 'Save Trigger'}
                </button>
              </div>

              <div className="nc-trigger-grid-3">
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                    Trigger Mode
                  </label>
                  <select
                    value={settings.schedule.triggerMode}
                    onChange={(e) => updateScheduleField('triggerMode', e.target.value)}
                    className="nc-input"
                  >
                    <option value="after_update_delay">After Attendance Update (Delay)</option>
                    <option value="immediate">Immediate (Real-Time)</option>
                    <option value="scheduled_time">Scheduled Daily Time</option>
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                    Delay After Update (mins)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={720}
                    placeholder="0"
                    value={settings.schedule.delayMinutes === 0 || settings.schedule.delayMinutes === '' || settings.schedule.delayMinutes == null ? '' : settings.schedule.delayMinutes}
                    onChange={(e) => updateScheduleField('delayMinutes', e.target.value === '' ? '' : Number(e.target.value))}
                    className="nc-input"
                    style={{ fontWeight: 600 }}
                  />
                  <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '4px' }}>
                    Default: 10 mins after Late/HD update
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                    Scheduled Time (IST)
                  </label>
                  <input
                    type="time"
                    value={settings.schedule.scheduledTimeIst}
                    onChange={(e) => updateScheduleField('scheduledTimeIst', e.target.value)}
                    className="nc-input"
                    style={{ fontWeight: 600 }}
                  />
                </div>
              </div>

              <div className="nc-trigger-grid-2">
                <label style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  padding: '12px',
                  borderRadius: '12px',
                  background: '#fffbfb',
                  border: '1px solid #fecaca',
                  cursor: 'pointer'
                }}>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.schedule.skipSundaysHolidays)}
                    onChange={(e) => updateScheduleField('skipSundaysHolidays', e.target.checked)}
                    className="nc-checkbox"
                    style={{ marginTop: '2px' }}
                  />
                  <div style={{ fontSize: '11.5px', lineHeight: 1.45 }}>
                    <div style={{ fontWeight: 700, color: '#0f172a' }}>Skip Sundays / Holidays</div>
                    <p style={{ fontSize: '11px', color: '#64748b', margin: '3px 0 0' }}>
                      Unchecked by default so notifications send <strong style={{ color: '#991b1b' }}>365 days/year</strong>. Employees &amp; admins can activate this to pause Sunday alerts.
                    </p>
                  </div>
                </label>

                <div style={{
                  padding: '12px',
                  borderRadius: '12px',
                  background: '#fffbfb',
                  border: '1px solid #fecaca'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0f172a' }}>Quiet Hours (Do Not Disturb)</span>
                    <input
                      type="checkbox"
                      aria-label="Enable Quiet Hours (Do Not Disturb)"
                      checked={Boolean(settings.schedule.quietHoursEnabled)}
                      onChange={(e) => updateScheduleField('quietHoursEnabled', e.target.checked)}
                      className="nc-checkbox"
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <input
                      type="time"
                      value={settings.schedule.quietStartIst}
                      onChange={(e) => updateScheduleField('quietStartIst', e.target.value)}
                      className="nc-input"
                      style={{ background: '#ffffff', padding: '6px 8px', fontWeight: 600 }}
                    />
                    <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>to</span>
                    <input
                      type="time"
                      value={settings.schedule.quietEndIst}
                      onChange={(e) => updateScheduleField('quietEndIst', e.target.value)}
                      className="nc-input"
                      style={{ background: '#ffffff', padding: '6px 8px', fontWeight: 600 }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Announcements / Broadcasts + Recent Log */}
          <div className="nc-col-stack">

            {/* CARD 3: ANNOUNCEMENTS / BROADCASTS */}
            <form onSubmit={handleSendBroadcast} className="nc-card nc-card-accent" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <h3 style={{ fontSize: '14.5px', fontWeight: 700, color: '#0f172a', margin: 0 }}>
                  Announcements / Broadcasts
                </h3>
                <p style={{ fontSize: '11.5px', color: '#64748b', margin: '2px 0 0' }}>
                  Deliver immediately to all or a filtered group of subscribed users
                </p>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                  Target Audience
                </label>
                <select
                  value={targetType}
                  onChange={(e) => setTargetType(e.target.value)}
                  className="nc-input"
                  style={{ fontWeight: 500 }}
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
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                    Select Role
                  </label>
                  <select
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value)}
                    className="nc-input"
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
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                    Select Department
                  </label>
                  <select
                    value={targetDept}
                    onChange={(e) => setTargetDept(e.target.value)}
                    className="nc-input"
                  >
                    <option value="">-- Choose Department ({departmentOptions.length}) --</option>
                    {departmentOptions.map((dept) => (
                      <option key={dept} value={dept}>{dept}</option>
                    ))}
                  </select>
                </div>
              )}

              {targetType === 'location' && (
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                    Select Location / Branch
                  </label>
                  <select
                    value={targetLocation}
                    onChange={(e) => setTargetLocation(e.target.value)}
                    className="nc-input"
                  >
                    <option value="">-- Choose Location ({locationOptions.length}) --</option>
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
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                    Select Employee
                  </label>
                  <select
                    value={targetEmpKey}
                    onChange={(e) => setTargetEmpKey(e.target.value)}
                    className="nc-input"
                  >
                    <option value="">-- Choose Employee ({employeeSelectOptions.length}) --</option>
                    {employeeSelectOptions.map((emp) => (
                      <option key={emp.empKey} value={emp.empKey}>
                        {emp.name}{emp.punch ? ` (${emp.punch})` : ''}{emp.dept ? ` - ${emp.dept}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                  Notification Title
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={broadcastTitle}
                  onChange={(e) => setBroadcastTitle(e.target.value)}
                  placeholder="e.g. Shift Reminder - Yash Honda"
                  className="nc-input"
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                  Message
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={broadcastBody}
                  onChange={(e) => setBroadcastBody(e.target.value)}
                  placeholder="Enter notification message..."
                  className="nc-input"
                  style={{ resize: 'vertical' }}
                />
              </div>

              <div className="nc-tap-row">
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                    Open Page on Tap
                  </label>
                  <select
                    value={openPageUrl}
                    onChange={(e) => setOpenPageUrl(e.target.value)}
                    className="nc-input"
                    style={{ fontWeight: 500 }}
                  >
                    {TAP_PAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>

                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  paddingBottom: '7px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  color: '#334155',
                  cursor: 'pointer'
                }}>
                  <input
                    type="checkbox"
                    checked={highPriority}
                    onChange={(e) => setHighPriority(e.target.checked)}
                    className="nc-checkbox"
                  />
                  <span>High Priority (Stay on Screen)</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={sendingBroadcast}
                className="nc-btn-broadcast"
              >
                <i className="fa-solid fa-paper-plane"></i>
                <span>{sendingBroadcast ? 'Sending Background Push...' : 'Send Background Push Now'}</span>
              </button>
            </form>

            {/* CARD 4: RECENT PWA PUSH LOG */}
            <div className="nc-card nc-card-accent">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px', paddingBottom: '8px', borderBottom: '1px solid #FEE2E2' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#0f172a' }}>
                  <i className="fa-solid fa-clock-rotate-left" style={{ color: '#DC2626' }}></i>
                  <span>RECENT PWA PUSH LOG</span>
                </span>
                <button
                  type="button"
                  disabled={refreshingSubs}
                  onClick={() => loadAll(true)}
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    color: '#B91C1C',
                    background: '#FEF2F2',
                    border: '1px solid #FECACA',
                    borderRadius: '8px',
                    padding: '4px 10px',
                    cursor: 'pointer'
                  }}
                >
                  {refreshingSubs ? 'Refreshing...' : 'Refresh Subscribers'}
                </button>
              </div>

              {logs.length === 0 ? (
                <div style={{ fontSize: '12px', color: '#94a3b8', padding: '10px 0' }}>
                  No PWA notifications sent in this session yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '280px', overflowY: 'auto' }}>
                  {logs.map((entry) => (
                    <div
                      key={entry.id}
                      style={{
                        padding: '9px 11px',
                        borderRadius: '10px',
                        background: '#FFFBFB',
                        border: '1px solid #FECACA',
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '8px',
                        fontSize: '12px'
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {entry.title}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                          {entry.targetSummary} • by {entry.actor} • {formatLogTimestamp(entry.createdAt)}
                        </div>
                      </div>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: '9999px',
                          fontSize: '10px',
                          fontWeight: 700,
                          flexShrink: 0,
                          background: entry.sent > 0 ? '#DC2626' : '#FEF2F2',
                          border: entry.sent > 0 ? '1px solid #B91C1C' : '1px solid #FECACA',
                          color: entry.sent > 0 ? '#FFFFFF' : '#991B1B'
                        }}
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
