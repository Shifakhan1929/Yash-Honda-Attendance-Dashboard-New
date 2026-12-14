import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOrgStore, useRealtimeTick } from '../../context/OrgStoreContext';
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
    punchInOut: { enabled: true },
    lateArrival: { enabled: true },
    missingPunch: { enabled: true },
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
    key: 'punchInOut',
    number: '0',
    title: 'Daily Punch IN & Punch OUT (Default)',
    badge: 'Employee · Default',
    badgeStyle: { background: '#ECFDF5', color: '#047857', border: '1px solid #A7F3D0' },
    desc: 'Automatically sends Punch IN and Punch OUT (with day status) alerts daily, excluding Missing Punch, Weekly Off, and Absent.',
    noSendNow: true
  },
  {
    key: 'lateArrival',
    number: '1',
    title: 'Late Arrival (Daily)',
    badge: 'Employee',
    badgeStyle: { background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' },
    desc: 'Notifies the employee immediately when marked Late (L) for the day.'
  },
  {
    key: 'missingPunch',
    number: '2',
    title: 'Missing Punch (MP)',
    badge: 'Employee',
    badgeStyle: { background: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' },
    desc: 'Notifies employee when only a single biometric punch is recorded for the day (MP).'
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
  const [personalizeMessage, setPersonalizeMessage] = useState(true);
  const [activeSimKey, setActiveSimKey] = useState('punchInOut');
  const [previewBrandMode, setPreviewBrandMode] = useState('HP');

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

  const notifCentreTick = useRealtimeTick(['all', 'employee', 'attendance']);
  useEffect(() => {
    if (notifCentreTick > 0) {
      loadAll(false);
    }
  }, [notifCentreTick, loadAll]);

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

  const handleSaveRules = async () => {
    setSavingRules(true);
    try {
      const cleanCriteria = {
        punchInOut: { enabled: settings.criteria?.punchInOut?.enabled !== false },
        lateArrival: { enabled: Boolean(settings.criteria?.lateArrival?.enabled) },
        missingPunch: { enabled: Boolean(settings.criteria?.missingPunch?.enabled) },
        absentToday: { enabled: Boolean(settings.criteria?.absentToday?.enabled) },
        earlyLogout: { enabled: Boolean(settings.criteria?.earlyLogout?.enabled) },
        halfDay: { enabled: Boolean(settings.criteria?.halfDay?.enabled) }
      };
      const res = await saveNotificationCentre({
        orgKey,
        criteria: cleanCriteria
      });
      if (res && res.ok) {
        if (res.settings) setSettings(res.settings);
        toast('Notification criteria rules saved.', 'success');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to save rules.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to save rules.', 'error');
    } finally {
      setSavingRules(false);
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
        personalize: personalizeMessage,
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
          padding: 12px 16px 56px;
          position: relative;
        }
        .nc-container {
          max-width: 1280px;
          width: 100%;
          margin: 0 auto;
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .nc-card {
          background: #ffffff;
          border: 1px solid #fecaca;
          border-radius: 16px;
          box-shadow: 0 4px 14px rgba(220, 38, 38, 0.05);
          padding: 12px 14px;
          box-sizing: border-box;
        }
        .nc-card-accent {
          border-top: 3px solid #dc2626;
        }
        .nc-grid-65-35 {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 12px;
          align-items: stretch;
        }
        @media (min-width: 1024px) {
          .nc-grid-65-35 {
            grid-template-columns: 65fr 35fr;
          }
        }
        .nc-grid-broadcast {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 10px;
          align-items: stretch;
        }
        @media (min-width: 640px) {
          .nc-grid-broadcast {
            grid-template-columns: 1fr 1.25fr;
          }
        }
        .nc-col-stack {
          display: flex;
          flex-direction: column;
          gap: 12px;
          min-width: 0;
        }
        .nc-card-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 10px;
          padding-bottom: 8px;
          border-bottom: 1px solid #fee2e2;
          flex-wrap: wrap;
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
          font-size: 0.72rem;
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
          font-size: 0.72rem;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          box-shadow: 0 2px 6px rgba(220, 38, 38, 0.22);
        }
        .nc-btn-emerald:hover { background: #b91c1c; }
        .nc-btn-sendnow {
          background: #ffffff;
          color: #b91c1c;
          border: 1px solid #fecaca;
          border-radius: 8px;
          padding: 5px 11px;
          font-size: 0.72rem;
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
          font-size: 0.8125rem;
          font-weight: 700;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          box-shadow: 0 4px 12px rgba(220, 38, 38, 0.25);
        }
        .nc-btn-broadcast:hover { background: #b91c1c; }
        .nc-btn-emerald:disabled, .nc-btn-sendnow:disabled, .nc-btn-broadcast:disabled {
          opacity: 0.6;
          cursor: default;
        }
        @media (max-width: 767px) {
          .nc-root {
            padding: 12px 12px 64px;
          }
          .nc-container, .nc-main-grid, .nc-col-stack {
            gap: 12px;
          }
          .nc-card {
            padding: 14px;
            border-radius: 16px;
          }
          .nc-rule-row {
            flex-wrap: wrap;
            gap: 10px;
            padding: 10px 12px;
          }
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
        <div className="nc-card" style={{ boxShadow: '0 4px 18px rgba(220, 38, 38, 0.06)' }}>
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
              <i className="fa-solid fa-bell" style={{ fontSize: '0.875rem' }}></i>
            </div>

            <div style={{ flex: '1 1 auto', minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
                <h2 style={{ fontSize: '0.875rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                  PWA Background Push &amp; Notification Center
                </h2>
                {vapidConfigured ? (
                  <span style={{
                    padding: '3px 10px',
                    borderRadius: '9999px',
                    fontSize: '0.625rem',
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
                    fontSize: '0.625rem',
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

              <p style={{ fontSize: '0.72rem', color: '#64748b', margin: '4px 0 0' }}>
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
                  <i className="fa-solid fa-mobile-screen-button" style={{ color: '#DC2626', fontSize: '0.72rem' }}></i>
                  <div style={{ lineHeight: 1.2 }}>
                    <div style={{ fontSize: '0.625rem', fontWeight: 700, letterSpacing: '0.05em', color: '#991B1B', textTransform: 'uppercase' }}>
                      SUBSCRIBED DEVICES
                    </div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#0f172a' }}>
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
                  fontSize: '0.72rem',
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
                      fontSize: '0.72rem',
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
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    <i className="fa-solid fa-paper-plane" style={{ fontSize: '0.72rem', color: '#DC2626' }}></i>
                    <span>{testingDevice ? 'Testing...' : 'Send Test to This Device'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {showDevicesDrawer && (
            <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid #FEE2E2' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#991B1B' }}>
                  Active Registered PWA Subscriptions ({subscribers.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowDevicesDrawer(false)}
                  style={{ fontSize: '0.72rem', fontWeight: 600, color: '#B91C1C', background: 'transparent', border: 'none', cursor: 'pointer' }}
                >
                  Close
                </button>
              </div>
              {subscribers.length === 0 ? (
                <div style={{ fontSize: '0.72rem', color: '#64748b', padding: '6px 0' }}>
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
                        fontSize: '0.72rem'
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {sub.userName || sub.userKey}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {[sub.role, sub.dept, sub.loc ? friendlyLocName(sub.loc) : null].filter(Boolean).join(' • ') || 'Subscriber'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveSubscriber(sub.subKey)}
                        title="Remove subscription"
                        style={{ padding: '4px 6px', borderRadius: '6px', background: 'transparent', border: 'none', color: '#DC2626', cursor: 'pointer', flexShrink: 0 }}
                      >
                        <i className="fa-solid fa-trash-can" style={{ fontSize: '0.72rem' }}></i>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* FULL-WIDTH: PREDEFINED NOTIFICATION CRITERIA (Matches WhatsApp Triggers Option 3) */}
        <div className="nc-card nc-card-accent">
          <div className="nc-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h3 style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                Predefined Notification Criteria
              </h3>
              <span style={{ fontSize: '0.625rem', fontWeight: 700, padding: '2px 8px', borderRadius: '9999px', background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0' }}>
                Controls automatic Web Push alerts to subscribed employees
              </span>
            </div>
            <button
              type="button"
              disabled={savingRules}
              onClick={handleSaveRules}
              className="nc-btn-emerald"
              style={{ fontSize: '0.72rem', padding: '5px 12px' }}
            >
              {savingRules ? 'Saving...' : 'Save Rules'}
            </button>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.72rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #f1f5f9', fontSize: '0.625rem', fontFamily: 'monospace', textTransform: 'uppercase', color: '#64748b' }}>
                  <th style={{ padding: '4px 8px', textAlign: 'left' }}>Rule</th>
                  <th style={{ padding: '4px 8px', textAlign: 'left' }}>Condition / Description</th>
                  <th style={{ padding: '4px 8px', textAlign: 'left' }}>Audience</th>
                  <th style={{ padding: '4px 8px', textAlign: 'left' }}>Actions</th>
                  <th style={{ padding: '4px 8px', textAlign: 'right' }}>On</th>
                </tr>
              </thead>
              <tbody>
                {CRITERIA_ROWS.map((row) => {
                  const cfg = settings.criteria[row.key] || { enabled: false };
                  const isBusy = sendingCritKey === row.key;
                  const isEnabled = Boolean(cfg.enabled);
                  const isPreviewing = activeSimKey === row.key;
                  return (
                    <tr
                      key={row.key}
                      style={{
                        borderBottom: '1px solid #f8fafc',
                        background: isPreviewing ? '#fef2f2' : '#ffffff'
                      }}
                    >
                      <td style={{ padding: '6px 8px', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap' }}>
                        {row.number}. {row.title}
                      </td>
                      <td style={{ padding: '6px 8px', color: '#64748b' }}>
                        {row.desc}
                      </td>
                      <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                        <span style={{ ...row.badgeStyle, padding: '2px 7px', borderRadius: '9999px', fontSize: '0.625rem', fontWeight: 700 }}>
                          {row.badge}
                        </span>
                      </td>
                      <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => setActiveSimKey(row.key)}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '0.625rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              background: isPreviewing ? '#DC2626' : '#FEF2F2',
                              color: isPreviewing ? '#FFFFFF' : '#B91C1C',
                              border: isPreviewing ? '1px solid #B91C1C' : '1px solid #FECACA'
                            }}
                          >
                            Preview
                          </button>
                          {!row.noSendNow && (
                            <button
                              type="button"
                              disabled={Boolean(sendingCritKey)}
                              onClick={() => handleSendCriterionNow(row.key)}
                              style={{
                                padding: '3px 8px',
                                borderRadius: '6px',
                                fontSize: '0.625rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                                background: '#FFFFFF',
                                color: '#334155',
                                border: '1px solid #CBD5E1'
                              }}
                            >
                              {isBusy ? 'Sending...' : 'Send Now'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          aria-label={`Allow automatic rule: ${row.title}`}
                          onClick={() => toggleCriterion(row.key)}
                          style={{
                            position: 'relative',
                            display: 'inline-flex',
                            alignItems: 'center',
                            width: '36px',
                            height: '20px',
                            borderRadius: '9999px',
                            border: 'none',
                            cursor: 'pointer',
                            background: isEnabled ? '#10B981' : '#CBD5E1',
                            transition: 'background 0.15s'
                          }}
                        >
                          <span
                            style={{
                              width: '14px',
                              height: '14px',
                              borderRadius: '9999px',
                              background: '#FFFFFF',
                              boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                              transform: isEnabled ? 'translateX(19px)' : 'translateX(3px)',
                              transition: 'transform 0.15s'
                            }}
                          />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 65 / 35 WORKSPACE: LEFT (Real-Time Punch Alerts + Broadcast) | RIGHT (Auto-Stretching PWA Push Preview) */}
        <div className="nc-grid-65-35">

          {/* LEFT COLUMN (65%): Real-Time Punch Alerts + Broadcast */}
          <div className="nc-col-stack">

            {/* DEDICATED CARD: REAL-TIME PUNCH IN / OUT ALERTS (ALWAYS ACTIVE) */}
            <div id="nc-card-punch-alerts-always-active" className="nc-card nc-card-accent">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                    Real-Time Punch IN / OUT Alerts
                  </h3>
                  <span style={{ padding: '2px 7px', borderRadius: '9999px', fontSize: '0.625rem', fontWeight: 800, background: '#ECFDF5', border: '1px solid #6EE7B7', color: '#047857' }}>
                    ALWAYS ACTIVE
                  </span>
                  <span style={{ padding: '2px 7px', borderRadius: '6px', fontSize: '0.625rem', fontWeight: 700, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}>
                    PWA PUSH ONLY
                  </span>
                </div>
              </div>
              <div style={{
                marginTop: '8px',
                padding: '8px 10px',
                borderRadius: '10px',
                background: '#FFFBFB',
                border: '1px solid #FEE2E2',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px'
              }}>
                <p style={{ margin: 0, fontSize: '0.72rem', color: '#334155' }}>
                  <strong style={{ color: '#047857' }}>IN: </strong>
                  <span style={{ fontStyle: 'italic' }}>
                    &ldquo;Good morning &lt;Employee Name&gt;, your Punch IN is recorded at 09:30 AM (Branch). Have a productive day ahead!&rdquo;
                  </span>
                </p>
                <p style={{ margin: 0, fontSize: '0.72rem', color: '#334155' }}>
                  <strong style={{ color: '#4338CA' }}>OUT: </strong>
                  <span style={{ fontStyle: 'italic' }}>
                    &ldquo;Good evening &lt;Employee Name&gt;, your Punch OUT has been recorded at 06:30 PM (Branch). Thank you for your work today — your attendance has been updated.&rdquo;
                  </span>
                </p>
              </div>
            </div>

            {/* CARD 3: BROADCAST MESSAGE (2-Column Compact Layout) */}
            <form onSubmit={handleSendBroadcast} className="nc-card nc-card-accent" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', paddingBottom: '6px', borderBottom: '1px solid #fee2e2' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '0.8125rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                    Broadcast Message
                  </h3>
                  <span style={{ fontSize: '0.625rem', color: '#64748b' }}>
                    Instant Web Push to subscribed users
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSimKey('broadcast')}
                  style={{
                    padding: '3px 9px',
                    borderRadius: '6px',
                    fontSize: '0.625rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: activeSimKey === 'broadcast' ? '#DC2626' : '#FFFFFF',
                    color: activeSimKey === 'broadcast' ? '#FFFFFF' : '#B91C1C',
                    border: '1px solid #FECACA'
                  }}
                >
                  Preview
                </button>
              </div>

              <div className="nc-grid-broadcast">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.625rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                      Target Audience
                    </label>
                    <select
                      value={targetType}
                      onChange={(e) => setTargetType(e.target.value)}
                      className="nc-input"
                      style={{ fontSize: '0.625rem', padding: '6px 9px', fontWeight: 500 }}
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
                    <select value={targetRole} onChange={(e) => setTargetRole(e.target.value)} className="nc-input" style={{ fontSize: '0.625rem', padding: '6px 9px' }}>
                      <option value="Employee">Employee</option>
                      <option value="HR">HR</option>
                      <option value="Manager">Manager</option>
                      <option value="Admin">Admin</option>
                      <option value="Owner">Owner</option>
                    </select>
                  )}

                  {targetType === 'dept' && (
                    <select value={targetDept} onChange={(e) => setTargetDept(e.target.value)} className="nc-input" style={{ fontSize: '0.625rem', padding: '6px 9px' }}>
                      <option value="">-- Choose Department ({departmentOptions.length}) --</option>
                      {departmentOptions.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
                    </select>
                  )}

                  {targetType === 'location' && (
                    <select value={targetLocation} onChange={(e) => setTargetLocation(e.target.value)} className="nc-input" style={{ fontSize: '0.625rem', padding: '6px 9px' }}>
                      <option value="">-- Choose Location ({locationOptions.length}) --</option>
                      {locationOptions.map((loc) => {
                        const friendly = friendlyLocName(loc);
                        return <option key={loc} value={loc}>{friendly !== loc ? `${friendly} (${loc})` : loc}</option>;
                      })}
                    </select>
                  )}

                  {targetType === 'employee' && (
                    <select value={targetEmpKey} onChange={(e) => setTargetEmpKey(e.target.value)} className="nc-input" style={{ fontSize: '0.625rem', padding: '6px 9px' }}>
                      <option value="">-- Choose Employee ({employeeSelectOptions.length}) --</option>
                      {employeeSelectOptions.map((emp) => (
                        <option key={emp.empKey} value={emp.empKey}>
                          {emp.name}{emp.punch ? ` (${emp.punch})` : ''}{emp.dept ? ` - ${emp.dept}` : ''}
                        </option>
                      ))}
                    </select>
                  )}

                  <div>
                    <label style={{ display: 'block', fontSize: '0.625rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                      Notification Title
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={broadcastTitle}
                      onChange={(e) => setBroadcastTitle(e.target.value)}
                      placeholder="e.g. Shift Reminder"
                      className="nc-input"
                      style={{ fontSize: '0.625rem', padding: '6px 9px' }}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <label style={{ display: 'block', fontSize: '0.625rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>
                    Message <span style={{ fontWeight: 500, color: '#64748b' }}>(supports {'{greeting}'} &amp; {'{name}'})</span>
                  </label>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={broadcastBody}
                    onChange={(e) => setBroadcastBody(e.target.value)}
                    placeholder="Enter Web Push notification message..."
                    className="nc-input"
                    style={{ resize: 'vertical', flex: 1, minHeight: '70px', fontSize: '0.72rem', padding: '6px 9px' }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.625rem', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
                    <input id="nc-personalize-checkbox" type="checkbox" checked={personalizeMessage} onChange={(e) => setPersonalizeMessage(e.target.checked)} className="nc-checkbox" />
                    <span>Personalize greeting</span>
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.625rem', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
                    <input type="checkbox" checked={highPriority} onChange={(e) => setHighPriority(e.target.checked)} className="nc-checkbox" />
                    <span>High Priority</span>
                  </label>
                  <select value={openPageUrl} onChange={(e) => setOpenPageUrl(e.target.value)} className="nc-input" style={{ width: 'auto', fontSize: '0.625rem', padding: '4px 8px' }}>
                    {TAP_PAGE_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>Tap: {opt.label}</option>)}
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={sendingBroadcast}
                  className="nc-btn-broadcast"
                  style={{ width: 'auto', padding: '7px 14px', fontSize: '0.72rem', borderRadius: '9px' }}
                >
                  <i className="fa-solid fa-paper-plane"></i>
                  <span>{sendingBroadcast ? 'Sending...' : 'Send Background Push Now'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* RIGHT COLUMN (35%): Auto-Stretching Live PWA Push Preview */}
          <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <div className="nc-card nc-card-accent" style={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '10px' }}>
              <div style={{ background: '#DC2626', color: '#FFFFFF', padding: '8px 10px', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <span style={{ width: '26px', height: '26px', borderRadius: '9999px', background: '#FFFFFF', color: '#DC2626', fontWeight: 900, fontSize: '0.625rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    {previewBrandMode}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800 }}>
                      {previewBrandMode === 'HP' ? 'Hairport' : 'Yash Honda'} App Push
                    </div>
                    <div style={{ fontSize: '0.625rem', opacity: 0.85 }}>MyAtt PWA Notification</div>
                  </div>
                </div>
                <div style={{ display: 'inline-flex', background: 'rgba(0,0,0,0.22)', borderRadius: '7px', padding: '2px', gap: '2px' }}>
                  <button
                    type="button"
                    onClick={() => setPreviewBrandMode('HP')}
                    style={{
                      border: 'none', borderRadius: '5px', padding: '2px 7px', fontSize: '0.625rem', fontWeight: 800, cursor: 'pointer',
                      background: previewBrandMode === 'HP' ? '#FFFFFF' : 'transparent',
                      color: previewBrandMode === 'HP' ? '#DC2626' : '#FFFFFF'
                    }}
                  >
                    Hairport
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewBrandMode('YH')}
                    style={{
                      border: 'none', borderRadius: '5px', padding: '2px 7px', fontSize: '0.625rem', fontWeight: 800, cursor: 'pointer',
                      background: previewBrandMode === 'YH' ? '#FFFFFF' : 'transparent',
                      color: previewBrandMode === 'YH' ? '#DC2626' : '#FFFFFF'
                    }}
                  >
                    Yash Honda
                  </button>
                </div>
              </div>

              <div style={{ background: '#FFF5F5', border: '1px solid #FECACA', borderRadius: '10px', padding: '12px', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '6px' }}>
                <div style={{ fontSize: '0.625rem', fontWeight: 800, color: '#DC2626', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  {activeSimKey === 'broadcast'
                    ? (broadcastTitle.trim() || `${previewBrandMode === 'HP' ? 'Hairport' : 'Yash Honda'} Announcement`)
                    : (CRITERIA_ROWS.find((r) => r.key === activeSimKey)?.title || 'PWA Push Preview')}
                </div>
                <div style={{ fontSize: '0.72rem', color: '#0f172a', lineHeight: 1.5 }}>
                  {activeSimKey === 'punchInOut' && 'Good morning Aman Sharma, your Punch IN is recorded at 09:30 AM. Have a productive day ahead!'}
                  {activeSimKey === 'lateArrival' && 'Good morning Aman Sharma, your attendance for today is marked Late (LT-18). Please ensure timely check-ins.'}
                  {activeSimKey === 'missingPunch' && 'Good evening Aman Sharma, only a single biometric punch was recorded today.'}
                  {activeSimKey === 'absentToday' && 'Good evening Aman Sharma, no biometric punch was recorded today, so your attendance is marked Absent (A).'}
                  {activeSimKey === 'earlyLogout' && 'Good evening Aman Sharma, your punch-out was recorded before shift end today.'}
                  {activeSimKey === 'halfDay' && 'Good evening Aman Sharma, your attendance for today has been marked as Half Day (HD).'}
                  {activeSimKey === 'broadcast' && (broadcastBody.trim() || 'Good morning Aman Sharma, please check your updated shift schedule in the MyAtt app.')}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', paddingTop: '4px' }}>
                <span style={{ fontSize: '0.625rem', fontWeight: 700, color: '#334155' }}>
                  Test Push on This Device
                </span>
                <button
                  type="button"
                  disabled={testingDevice}
                  onClick={handleTestThisDevice}
                  className="nc-btn-emerald"
                  style={{ fontSize: '0.625rem', padding: '5px 11px' }}
                >
                  {testingDevice ? 'Sending...' : 'Send Test Push'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* FULL-WIDTH: LIVE PWA NOTIFICATION DISPATCH LOG */}
        <div className="nc-card nc-card-accent">
          <div className="nc-card-header" style={{ marginBottom: '8px', paddingBottom: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#0f172a' }}>
                <i className="fa-solid fa-clock-rotate-left" style={{ color: '#DC2626' }}></i>
                <span>Live PWA Notification Log</span>
              </span>
              <span style={{ fontSize: '0.625rem', fontWeight: 700, padding: '2px 7px', borderRadius: '6px', background: '#f1f5f9', color: '#334155', border: '1px solid #e2e8f0' }}>
                Recent Logs: {logs.length}
              </span>
              <span style={{ fontSize: '0.625rem', fontWeight: 700, padding: '2px 7px', borderRadius: '6px', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }}>
                Active Devices: {subscribers.length}
              </span>
            </div>
            <button
              type="button"
              disabled={refreshingSubs}
              onClick={() => loadAll(true)}
              style={{
                fontSize: '0.625rem',
                fontWeight: 700,
                color: '#B91C1C',
                background: '#FEF2F2',
                border: '1px solid #FECACA',
                borderRadius: '8px',
                padding: '4px 10px',
                cursor: 'pointer'
              }}
            >
              {refreshingSubs ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          {logs.length === 0 ? (
            <div style={{ fontSize: '0.72rem', color: '#94a3b8', padding: '10px 0', textAlign: 'center' }}>
              No PWA notifications logged yet.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.625rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #f1f5f9', fontSize: '0.625rem', fontFamily: 'monospace', textTransform: 'uppercase', color: '#64748b' }}>
                    <th style={{ padding: '5px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>Timestamp</th>
                    <th style={{ padding: '5px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>Notification Title</th>
                    <th style={{ padding: '5px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>Target Audience</th>
                    <th style={{ padding: '5px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>Sent By</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>Delivered</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((entry) => (
                    <tr key={entry.id} style={{ borderBottom: '1px solid #f8fafc' }}>
                      <td style={{ padding: '5px 8px', color: '#64748b', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                        {formatLogTimestamp(entry.createdAt)}
                      </td>
                      <td style={{ padding: '5px 8px', fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap' }}>
                        {entry.title}
                      </td>
                      <td style={{ padding: '5px 8px', color: '#475569', whiteSpace: 'nowrap' }}>
                        {entry.targetSummary}
                      </td>
                      <td style={{ padding: '5px 8px', color: '#64748b', whiteSpace: 'nowrap' }}>
                        {entry.actor}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            padding: '1px 7px',
                            borderRadius: '9999px',
                            fontSize: '0.625rem',
                            fontWeight: 700,
                            background: entry.sent > 0 ? '#ECFDF5' : '#FEF2F2',
                            border: entry.sent > 0 ? '1px solid #A7F3D0' : '1px solid #FECACA',
                            color: entry.sent > 0 ? '#047857' : '#B91C1C'
                          }}
                        >
                          {entry.sent}/{entry.attempted}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
