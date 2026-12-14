import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { MONTHS, friendlyLocName } from '../../utils/constants';
import ModalPortal from '../common/ModalPortal';
import {
  fetchWhatsAppStatus,
  fetchWhatsAppQr,
  controlWhatsAppSession,
  saveWhatsAppConfig,
  sendWhatsAppDispatch,
  clearWhatsAppLogs
} from '../../api/apiClient';

const DEFAULT_SETTINGS = {
  criteria: {
    lateArrival: { enabled: true },
    missingPunch: { enabled: true },
    absentToday: { enabled: false },
    earlyLogout: { enabled: false },
    halfDay: { enabled: true }
  },
  adminAlerts: {
    attendanceUploaded: false,
    lockWarning: false
  },
  schedule: {
    triggerMode: 'scheduled_time',
    triggerActive: false,
    delaySeconds: 10,
    delayMinutes: 10,
    delayUnit: 'seconds',
    scheduledTimeIst: '',
    skipSundaysHolidays: false,
    quietHoursEnabled: false,
    quietStartIst: '21:00',
    quietEndIst: '08:00'
  }
};

function formatIstTime12h(hhmm) {
  const raw = String(hhmm || '').trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return raw || '—';
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return raw;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
}

function getTriggerDelaySeconds(trig) {
  if (!trig || typeof trig !== 'object') return 10;
  const raw = trig.delaySeconds !== undefined ? Number(trig.delaySeconds) : Number(trig.delayMinutes);
  return Number.isFinite(raw) ? Math.max(0, Math.min(3600, Math.round(raw))) : 10;
}

function getTriggerModeMeta(triggerMode, delaySeconds, scheduledTimeIst) {
  const mode = String(triggerMode || 'scheduled_time').trim();
  const secs = Number.isFinite(Number(delaySeconds)) ? Math.max(0, Math.round(Number(delaySeconds))) : 10;
  if (mode === 'immediate') {
    return {
      label: 'Immediate (Real-Time)',
      detail: `${secs}s + random 0–10s wait between messages`
    };
  }
  if (mode === 'scheduled_time') {
    const timeText = scheduledTimeIst ? `${formatIstTime12h(scheduledTimeIst)} IST` : 'Time not set';
    return {
      label: 'Scheduled Daily Time',
      detail: `Daily at ${timeText} • ${secs}s + random 0–10s wait`
    };
  }
  return {
    label: 'After Attendance Update (Delay)',
    detail: `${secs}s after update • ${secs}s + random 0–10s wait`
  };
}

function isSameTriggerConfig(a, b) {
  if (!a || !b) return false;
  const modeA = a.triggerMode || 'scheduled_time';
  const modeB = b.triggerMode || 'scheduled_time';
  if (modeA !== modeB) return false;
  const secsA = getTriggerDelaySeconds(a);
  const secsB = getTriggerDelaySeconds(b);
  if (secsA !== secsB) return false;
  if (modeA === 'scheduled_time') {
    return (a.scheduledTimeIst || '') === (b.scheduledTimeIst || '');
  }
  return (a.scheduledTimeIst || '') === (b.scheduledTimeIst || '');
}

function getSavedTriggersStorageKey(orgKey) {
  return `wa_saved_triggers_${String(orgKey || 'yashhonda').trim().toLowerCase()}`;
}

function readLocalSavedTriggers(orgKey) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(getSavedTriggersStorageKey(orgKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalSavedTriggers(orgKey, list) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      getSavedTriggersStorageKey(orgKey),
      JSON.stringify(Array.isArray(list) ? list : [])
    );
  } catch {
    // Ignore storage quota errors
  }
}

function formatDispatchTimestamp(iso) {
  if (!iso) return '—';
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

export default function WhatsAppTab() {
  const {
    switchAdminTab,
    allRosterEmployees,
    activeDepartments,
    orgBranches,
    selectedMonthIdx,
    selectedYear,
    currentOrgKey
  } = useOrgStore();

  const { rules } = useRules();
  const { currentUser, hasRbacPermission } = useAuth();
  const { toast } = useModal();

  const orgKey = (currentUser && currentUser.orgKey) || currentOrgKey || 'yashhonda';
  const userRole = currentUser?.role || 'Employee';
  const canEditWhatsApp =
    ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO'].includes(userRole) ||
    Boolean(hasRbacPermission && hasRbacPermission(userRole, 'whatsapp_editConfig'));

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [bridgeStatus, setBridgeStatus] = useState({
    configured: false,
    sessionStatus: 'NOT_CONFIGURED',
    connected: false,
    phone: null,
    qrAvailable: false,
    queueLength: 0,
    isProcessing: false,
    sentTodayCount: 0,
    dailyMaxMessages: 50
  });

  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [monthlyLimit, setMonthlyLimit] = useState(1000);
  const [quota, setQuota] = useState({ dailyCount: 0, monthlyCount: 0 });
  const [logs, setLogs] = useState([]);
  const [subscribers, setSubscribers] = useState([]);
  const [subscriberStats, setSubscriberStats] = useState({ total: 0, active: 0, optedOut: 0, missingPhone: 0 });
  const [showStaffDrawer, setShowStaffDrawer] = useState(false);

  // Criteria & Schedule save states
  const [savingRules, setSavingRules] = useState(false);
  const [savingTrigger, setSavingTrigger] = useState(false);
  const [savedTriggers, setSavedTriggers] = useState(() => readLocalSavedTriggers(orgKey));
  const [deletingTriggerId, setDeletingTriggerId] = useState(null);
  const [sendingCritKey, setSendingCritKey] = useState(null);

  // Simulator & Test states
  const [activeSimTrigger, setActiveSimTrigger] = useState('lateArrival');
  const [previewBrandMode, setPreviewBrandMode] = useState('auto'); // 'auto' | 'HP' | 'YH'
  const [testPhone, setTestPhone] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);

  // Broadcast composer (Notification Centre parity)
  const [targetType, setTargetType] = useState('all');
  const [targetRole, setTargetRole] = useState('Employee');
  const [targetDept, setTargetDept] = useState('');
  const [targetLocation, setTargetLocation] = useState('');
  const [targetEmpKey, setTargetEmpKey] = useState('');
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [isBroadcasting, setIsBroadcasting] = useState(false);

  // QR Modal state
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState(null);
  const [qrError, setQrError] = useState('');
  const [qrStateLabel, setQrStateLabel] = useState('');
  const qrPollRef = useRef(null);

  const loadStatus = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await fetchWhatsAppStatus(orgKey);
      if (res && res.ok) {
        setBridgeStatus({
          configured: Boolean(res.configured),
          sessionStatus: res.sessionStatus || (res.configured ? 'DISCONNECTED' : 'NOT_CONFIGURED'),
          connected: Boolean(res.connected),
          phone: res.phone || null,
          qrAvailable: Boolean(res.qrAvailable),
          queueLength: Number(res.queueLength || 0),
          isProcessing: Boolean(res.isProcessing),
          sentTodayCount: Number(res.sentTodayCount ?? res.quota?.dailyCount ?? 0),
          dailyMaxMessages: Number(res.dailyMaxMessages || res.config?.dailyLimit || 50)
        });
        if (res.config) {
          setSettings({
            criteria: { ...DEFAULT_SETTINGS.criteria, ...(res.config.criteria || {}) },
            adminAlerts: { ...DEFAULT_SETTINGS.adminAlerts, ...(res.config.adminAlerts || {}) },
            schedule: { ...DEFAULT_SETTINGS.schedule, ...(res.config.schedule || {}) }
          });
          if (Array.isArray(res.config.savedTriggers)) {
            setSavedTriggers(res.config.savedTriggers);
            writeLocalSavedTriggers(orgKey, res.config.savedTriggers);
          } else {
            setSavedTriggers(readLocalSavedTriggers(orgKey));
          }
          if (res.config.monthlyLimit) setMonthlyLimit(Number(res.config.monthlyLimit));
        }
        if (res.quota) {
          setQuota({
            dailyCount: Number(res.quota.dailyCount || 0),
            monthlyCount: Number(res.quota.monthlyCount || 0)
          });
        }
        if (Array.isArray(res.logs)) setLogs(res.logs);
        if (Array.isArray(res.subscribers)) setSubscribers(res.subscribers);
        if (res.subscriberStats) setSubscriberStats(res.subscriberStats);
      }
    } catch (err) {
      console.warn('[WhatsAppTab] Status load error:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [orgKey]);

  useEffect(() => {
    loadStatus(false);
  }, [loadStatus]);

  // Auto-refresh while any queued WhatsApp messages are still being paced on Render
  const hasQueuedMessages = useMemo(
    () => logs.some((l) => l && l.status === 'Queued') || bridgeStatus.queueLength > 0 || bridgeStatus.isProcessing,
    [logs, bridgeStatus.queueLength, bridgeStatus.isProcessing]
  );

  useEffect(() => {
    if (!hasQueuedMessages) return undefined;
    const timer = setInterval(() => {
      loadStatus(false);
    }, 3000);
    return () => clearInterval(timer);
  }, [hasQueuedMessages, loadStatus]);

  // Poll QR state while QR linking modal is open
  const pollQr = useCallback(async () => {
    try {
      const res = await fetchWhatsAppQr(orgKey);
      if (!res || !res.ok) {
        setQrError((res && (res.error || res.message)) || 'Unable to reach WhatsApp Bridge.');
        setQrLoading(false);
        return;
      }
      if (res.connected || res.status === 'WORKING') {
        setQrDataUrl(null);
        setQrError('');
        setQrModalOpen(false);
        toast(`WhatsApp linked successfully (+${res.phone || 'connected'})`, 'success');
        loadStatus(false);
        return;
      }
      setQrError('');
      setQrStateLabel(res.status || 'SCAN_QR_CODE');
      setQrDataUrl(res.qrDataUrl || null);
      setQrLoading(false);
    } catch (err) {
      setQrError(err.message || 'Bridge waking up — retrying...');
      setQrLoading(false);
    }
  }, [orgKey, loadStatus, toast]);

  useEffect(() => {
    if (!qrModalOpen) {
      if (qrPollRef.current) {
        clearInterval(qrPollRef.current);
        qrPollRef.current = null;
      }
      return;
    }
    setQrLoading(true);
    setQrError('');
    setQrDataUrl(null);
    pollQr();
    qrPollRef.current = setInterval(pollQr, 3000);
    return () => {
      if (qrPollRef.current) {
        clearInterval(qrPollRef.current);
        qrPollRef.current = null;
      }
    };
  }, [qrModalOpen, pollQr]);

  // Dynamic rules & roster helpers
  const lateGrace = rules?.lateGraceMinutes ?? rules?.lateGraceMins ?? 5;
  const earlyGrace = rules?.earlyGraceMinutes ?? rules?.earlyExitTolerance ?? 5;
  const shiftStart = rules?.shiftStartTime || '09:30';
  const shiftEnd = rules?.shiftEndTime || '18:30';
  const absentCeil = rules?.absentCeilingHours !== undefined ? Number(rules.absentCeilingHours) : 4.0;

  const activeYear = selectedYear || new Date().getFullYear();
  const curMon = MONTHS[selectedMonthIdx]?.short ? `${MONTHS[selectedMonthIdx].short} ${activeYear}` : 'Dec 2026';
  const currentActiveDay = new Date().getDate();

  const roster = useMemo(() => {
    if (Array.isArray(allRosterEmployees)) return allRosterEmployees;
    if (typeof allRosterEmployees === 'function') return allRosterEmployees();
    return [];
  }, [allRosterEmployees]);

  const activeStaff = useMemo(() => {
    return roster.filter((emp) => {
      if (!emp) return false;
      const inactive = emp.isActive === false || emp.terminated === true || String(emp.status || 'active').toLowerCase() === 'inactive';
      return !inactive;
    });
  }, [roster]);

  const employeeSelectOptions = useMemo(() => {
    const byKey = new Map();
    for (const emp of activeStaff) {
      const ek = String(emp.empKey || emp.emp_key || (emp.punc ? `punc_${emp.punc}` : emp.id) || '').trim();
      if (!ek || byKey.has(ek)) continue;
      byKey.set(ek, {
        empKey: ek,
        name: String(emp.name || ek).trim(),
        phone: String(emp.phone || '').trim(),
        dept: String(emp._deptName || emp.dept || emp.deptName || '').trim()
      });
    }
    for (const sub of subscribers) {
      if (!sub || !sub.empKey || byKey.has(sub.empKey)) continue;
      byKey.set(sub.empKey, {
        empKey: sub.empKey,
        name: sub.name || sub.empKey,
        phone: sub.phone || '',
        dept: sub.dept || ''
      });
    }
    return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [activeStaff, subscribers]);

  const departmentOptions = useMemo(() => {
    const set = new Set();
    for (const d of (activeDepartments || [])) {
      const name = typeof d === 'string' ? d : (d && (d.name || d.deptName));
      if (name && String(name).trim()) set.add(String(name).trim());
    }
    for (const e of activeStaff) {
      const dName = e && (e._deptName || e.dept || e.deptName);
      if (dName && String(dName).trim()) set.add(String(dName).trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeDepartments, activeStaff]);

  const locationOptions = useMemo(() => {
    const set = new Set();
    for (const b of (orgBranches || [])) {
      const bName = typeof b === 'string' ? b : (b && (b.name || b.branch_name || b.branchName || b.code || b.branch_code));
      if (bName && String(bName).trim()) set.add(String(bName).trim());
    }
    for (const e of activeStaff) {
      if (e && e.loc && String(e.loc).trim()) set.add(String(e.loc).trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [orgBranches, activeStaff]);

  const previewEmpName = activeStaff.length > 0 && activeStaff[0].name ? activeStaff[0].name : 'Aman Sharma';
  const previewEmpLoc = activeStaff.length > 0 && activeStaff[0].loc ? String(activeStaff[0].loc) : '';
  const autoPreviewBrandTitle = /\bhairport\b/i.test(previewEmpLoc) ? 'Hairport' : 'Yash Honda';
  const previewBrandTitle = previewBrandMode === 'HP'
    ? 'Hairport'
    : previewBrandMode === 'YH'
      ? 'Yash Honda'
      : autoPreviewBrandTitle;
  const previewBrandInitials = previewBrandTitle === 'Hairport' ? 'HP' : 'YH';
  const previewHrContactLine = `Please save this official ${previewBrandTitle} HR number in your contacts to ensure uninterrupted attendance alerts.`;

  const criteriaRows = useMemo(() => ([
    {
      key: 'lateArrival',
      number: '1',
      title: 'Late Arrival (Daily)',
      badge: 'Employee',
      badgeStyle: { background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A' },
      desc: `Notifies employee when clock-in exceeds shift start (${shiftStart}) by > ${lateGrace}m grace.`
    },
    {
      key: 'missingPunch',
      number: '2',
      title: 'Missing Punch (MP)',
      badge: 'Employee',
      badgeStyle: { background: '#FFE4E6', color: '#BE123C', border: '1px solid #FECDD3' },
      desc: 'Notifies employee when only a single biometric punch is recorded for the day (MP).'
    },
    {
      key: 'absentToday',
      number: '3',
      title: 'Marked Absent Today',
      badge: 'Employee',
      badgeStyle: { background: '#EEF2FF', color: '#4338CA', border: '1px solid #C7D2FE' },
      desc: `Alerts employee when worked duration is below minimum threshold (< ${absentCeil.toFixed(1)}h).`
    },
    {
      key: 'earlyLogout',
      number: '4',
      title: 'Early Logout',
      badge: 'Employee',
      badgeStyle: { background: '#F1F5F9', color: '#334155', border: '1px solid #CBD5E1' },
      desc: `Notifies employee when punch-out is before shift end (${shiftEnd}) beyond ${earlyGrace}m tolerance.`
    },
    {
      key: 'halfDay',
      number: '5',
      title: 'Half Day (HD)',
      badge: 'Employee',
      badgeStyle: { background: '#E0F2FE', color: '#0369A1', border: '1px solid #BAE6FD' },
      desc: 'Alerts employees when their attendance for the day is marked as Half Day (HD).'
    }
  ]), [shiftStart, shiftEnd, lateGrace, earlyGrace, absentCeil]);

  // Rule state handlers (matching NotificationCentreTab)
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

  const toggleAdminAlert = (key) => {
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

  const buildCleanCriteriaPayload = (critState = {}) => ({
    lateArrival: { enabled: Boolean(critState?.lateArrival?.enabled) },
    missingPunch: { enabled: Boolean(critState?.missingPunch?.enabled) },
    absentToday: { enabled: Boolean(critState?.absentToday?.enabled) },
    earlyLogout: { enabled: Boolean(critState?.earlyLogout?.enabled) },
    halfDay: { enabled: Boolean(critState?.halfDay?.enabled) }
  });

  const buildCleanAdminAlertsPayload = (alertsState = {}) => ({
    attendanceUploaded: Boolean(alertsState?.attendanceUploaded),
    lockWarning: Boolean(alertsState?.lockWarning)
  });

  const handleSaveRules = async () => {
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    setSavingRules(true);
    try {
      const cleanCriteria = buildCleanCriteriaPayload(settings.criteria);
      const res = await saveWhatsAppConfig({
        orgKey,
        criteria: cleanCriteria,
        adminAlerts: buildCleanAdminAlertsPayload(settings.adminAlerts),
        schedule: {
          triggerActive: Boolean(settings.schedule.triggerActive),
          skipSundaysHolidays: false,
          quietHoursEnabled: false
        }
      });
      if (res && res.ok) {
        if (res.config) {
          setSettings((prev) => ({
            ...prev,
            criteria: res.config.criteria || prev.criteria,
            adminAlerts: res.config.adminAlerts || prev.adminAlerts,
            schedule: res.config.schedule || prev.schedule
          }));
        }
        toast('WhatsApp notification criteria saved.', 'success');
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
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    const mode = settings.schedule.triggerMode || 'scheduled_time';
    const cleanTimeIst = String(settings.schedule.scheduledTimeIst || '').trim();
    if (mode === 'scheduled_time' && !cleanTimeIst) {
      toast('Please choose Scheduled Time (IST) before saving.', 'warning');
      return;
    }

    setSavingTrigger(true);
    try {
      const rawDelay = settings.schedule.delaySeconds === '' || settings.schedule.delaySeconds == null
        ? 0
        : Number(settings.schedule.delaySeconds);
      const cleanDelaySecs = Number.isFinite(rawDelay) ? Math.max(0, Math.min(3600, Math.round(rawDelay))) : 10;
      const cleanSchedule = {
        ...settings.schedule,
        triggerMode: mode,
        triggerActive: true,
        delaySeconds: cleanDelaySecs,
        delayUnit: 'seconds',
        scheduledTimeIst: cleanTimeIst,
        skipSundaysHolidays: false,
        quietHoursEnabled: false
      };
      const newEntry = {
        id: `trig_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        triggerMode: mode,
        delaySeconds: cleanDelaySecs,
        scheduledTimeIst: cleanTimeIst,
        savedAt: new Date().toISOString()
      };
      const nextSaved = [
        newEntry,
        ...savedTriggers.filter((item) => !isSameTriggerConfig(item, newEntry))
      ].slice(0, 20);

      const res = await saveWhatsAppConfig({
        orgKey,
        criteria: buildCleanCriteriaPayload(settings.criteria),
        adminAlerts: buildCleanAdminAlertsPayload(settings.adminAlerts),
        schedule: cleanSchedule,
        savedTriggers: nextSaved
      });
      if (res && res.ok) {
        if (res.config) {
          setSettings((prev) => ({
            ...prev,
            criteria: res.config.criteria || prev.criteria,
            adminAlerts: res.config.adminAlerts || prev.adminAlerts,
            schedule: res.config.schedule || prev.schedule
          }));
        }
        const persisted = Array.isArray(res.config?.savedTriggers) ? res.config.savedTriggers : nextSaved;
        setSavedTriggers(persisted);
        writeLocalSavedTriggers(orgKey, persisted);
        toast('WhatsApp trigger saved & activated.', 'success');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to save trigger schedule.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to save trigger schedule.', 'error');
    } finally {
      setSavingTrigger(false);
    }
  };

  const handleApplySavedTrigger = async (trig) => {
    if (!canEditWhatsApp || !trig) return;
    const cleanDelaySecs = getTriggerDelaySeconds(trig);
    const cleanSchedule = {
      ...settings.schedule,
      triggerMode: trig.triggerMode || 'scheduled_time',
      triggerActive: true,
      delaySeconds: cleanDelaySecs,
      delayUnit: 'seconds',
      scheduledTimeIst: trig.scheduledTimeIst || '',
      skipSundaysHolidays: false,
      quietHoursEnabled: false
    };
    setSettings((prev) => ({ ...prev, schedule: cleanSchedule }));
    setSavingTrigger(true);
    try {
      const res = await saveWhatsAppConfig({
        orgKey,
        criteria: buildCleanCriteriaPayload(settings.criteria),
        adminAlerts: buildCleanAdminAlertsPayload(settings.adminAlerts),
        schedule: cleanSchedule
      });
      if (res && res.ok) {
        if (res.config) {
          setSettings((prev) => ({
            ...prev,
            criteria: res.config.criteria || prev.criteria,
            adminAlerts: res.config.adminAlerts || prev.adminAlerts,
            schedule: res.config.schedule || prev.schedule
          }));
        }
        toast('Saved trigger applied & activated.', 'success');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to apply trigger.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to apply trigger.', 'error');
    } finally {
      setSavingTrigger(false);
    }
  };

  const handleDeleteTrigger = async (triggerId) => {
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    setDeletingTriggerId(triggerId);
    const deletedItem = savedTriggers.find((item) => item && item.id === triggerId);
    const nextSaved = savedTriggers.filter((item) => item && item.id !== triggerId);
    const deletedWasActive = Boolean(
      settings.schedule.triggerActive &&
      deletedItem &&
      isSameTriggerConfig(deletedItem, settings.schedule)
    );
    const shouldDeactivate = nextSaved.length === 0 || deletedWasActive;
    const payload = {
      orgKey,
      savedTriggers: nextSaved,
      ...(shouldDeactivate
        ? {
            schedule: {
              ...settings.schedule,
              triggerActive: false
            }
          }
        : {})
    };
    try {
      const res = await saveWhatsAppConfig(payload);
      if (res && res.ok) {
        if (res.config?.schedule) {
          setSettings((prev) => ({ ...prev, schedule: res.config.schedule }));
        } else if (shouldDeactivate) {
          setSettings((prev) => ({
            ...prev,
            schedule: { ...prev.schedule, triggerActive: false }
          }));
        }
        const persisted = Array.isArray(res.config?.savedTriggers) ? res.config.savedTriggers : nextSaved;
        setSavedTriggers(persisted);
        writeLocalSavedTriggers(orgKey, persisted);
        toast(
          shouldDeactivate
            ? 'Saved trigger deleted. Auto-dispatch paused until you save a trigger.'
            : 'Saved trigger deleted.',
          'success'
        );
      } else {
        toast((res && (res.error || res.message)) || 'Failed to delete saved trigger.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to delete saved trigger.', 'error');
    } finally {
      setDeletingTriggerId(null);
    }
  };

  const handleSendCriterionNow = async (criterion) => {
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    if (!bridgeStatus.configured || !bridgeStatus.connected) {
      toast('Link WhatsApp via QR code first before sending alerts.', 'error');
      return;
    }
    setSendingCritKey(criterion);
    try {
      const res = await sendWhatsAppDispatch({
        orgKey,
        mode: 'criterion',
        criterion
      });
      if (res && res.ok) {
        if (Array.isArray(res.logs)) setLogs(res.logs);
        if (res.quota) setQuota(res.quota);
        toast(res.message || `Evaluated WhatsApp rule (${res.queued || 0} queued).`, res.queued > 0 ? 'success' : 'info');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to run WhatsApp criterion.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to run WhatsApp criterion.', 'error');
    } finally {
      setSendingCritKey(null);
    }
  };

  const handleSendBroadcast = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    const title = broadcastTitle.trim();
    const body = broadcastBody.trim();
    if (!body) {
      toast('Please enter the announcement message.', 'error');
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
    if (!bridgeStatus.configured || !bridgeStatus.connected) {
      toast('Link WhatsApp via QR code first before broadcasting.', 'error');
      return;
    }

    setActiveSimTrigger('broadcast');
    setIsBroadcasting(true);
    try {
      const res = await sendWhatsAppDispatch({
        orgKey,
        mode: 'broadcast',
        title,
        text: body,
        targetType,
        targetRole: targetType === 'role' ? targetRole : undefined,
        targetDept: targetType === 'dept' ? targetDept : undefined,
        targetLocation: targetType === 'location' ? targetLocation : undefined,
        targetEmpKey: targetType === 'employee' ? targetEmpKey : undefined
      });
      if (res && res.ok) {
        if (Array.isArray(res.logs)) setLogs(res.logs);
        if (res.quota) setQuota(res.quota);
        toast(res.message || `Broadcast queued (${res.queued} staff).`, 'success');
        setBroadcastTitle('');
        setBroadcastBody('');
      } else {
        toast((res && (res.error || res.message)) || 'Broadcast dispatch failed.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Broadcast dispatch failed.', 'error');
    } finally {
      setIsBroadcasting(false);
    }
  };

  const handleOpenQrModal = () => {
    if (!bridgeStatus.configured) {
      toast('Set WA_BRIDGE_URL and WHATSAPP_BRIDGE_SECRET in backend .env first.', 'warning');
      return;
    }
    setQrModalOpen(true);
  };

  const handleDisconnectSession = async () => {
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    setIsLoggingOut(true);
    try {
      const res = await controlWhatsAppSession({ orgKey, action: 'logout' });
      if (res && res.ok) {
        toast('WhatsApp linked device disconnected.', 'info');
        await loadStatus(false);
      } else {
        toast((res && (res.error || res.message)) || 'Failed to disconnect session.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to disconnect session.', 'error');
    } finally {
      setIsLoggingOut(false);
    }
  };

  const buildSimulatorPlainText = () => {
    if (activeSimTrigger === 'lateArrival') {
      return `Dear ${previewEmpName}, your clock-in exceeded the shift grace limit (${lateGrace} mins) on ${currentActiveDay}-${curMon}. Shift start: ${shiftStart}. Status logged as LATE.`;
    }
    if (activeSimTrigger === 'missingPunch') {
      return `Dear ${previewEmpName}, only a single biometric punch was recorded on ${currentActiveDay}-${curMon}. Status is logged as MISSING PUNCH (MP). Please submit a regularization request in your Employee Portal if you completed your shift.`;
    }
    if (activeSimTrigger === 'earlyLogout') {
      return `Dear ${previewEmpName}, your punch-out was recorded before scheduled shift completion (${shiftEnd}) on ${currentActiveDay}-${curMon}. Early tolerance buffer: ${earlyGrace} mins.`;
    }
    if (activeSimTrigger === 'absentToday') {
      return `Dear ${previewEmpName}, your recorded work duration on ${currentActiveDay}-${curMon} was below the minimum shift threshold (< ${absentCeil.toFixed(1)} hrs). Status logged as ABSENT.`;
    }
    if (activeSimTrigger === 'halfDay') {
      return `Dear ${previewEmpName}, your attendance for ${currentActiveDay}-${curMon} has been logged as HALF DAY (HD). Check your Employee Portal for details.`;
    }
    const heading = broadcastTitle.trim() || `${previewBrandTitle} Announcement`;
    const customTxt = broadcastBody.trim() || 'Dear staff, please note that quarterly workshop safety review and tool audit will commence tomorrow at 08:30 AM.';
    return `Dear Employee,\n\n[${heading}]\n${customTxt}\n\n— ${previewBrandTitle} HR & Management`;
  };

  const handleSendTest = async () => {
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    const phone = testPhone.trim();
    if (!phone) {
      toast('Enter a recipient WhatsApp phone number first.', 'error');
      return;
    }
    if (!bridgeStatus.configured || !bridgeStatus.connected) {
      toast('Link WhatsApp via QR code first before sending messages.', 'error');
      return;
    }

    const typeMap = {
      lateArrival: 'Late Alert',
      missingPunch: 'Missing Punch (MP)',
      earlyLogout: 'Early Logout',
      absentToday: 'Absent Alert',
      halfDay: 'Half Day (HD)',
      broadcast: 'Dealership Announcement'
    };

    setIsSendingTest(true);
    try {
      const res = await sendWhatsAppDispatch({
        orgKey,
        mode: 'test',
        phone,
        type: typeMap[activeSimTrigger] || 'Test Alert',
        text: buildSimulatorPlainText()
      });
      if (res && res.ok) {
        if (Array.isArray(res.logs)) setLogs(res.logs);
        if (res.quota) setQuota(res.quota);
        toast(res.message || `WhatsApp test sent to ${phone}`, 'success');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to send test message.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to send test message.', 'error');
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleClearLog = async () => {
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    try {
      const res = await clearWhatsAppLogs(orgKey);
      if (res && res.ok) {
        setLogs([]);
        toast('WhatsApp dispatch log cleared.', 'info');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to clear log.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to clear log.', 'error');
    }
  };

  const simContent = useMemo(() => {
    const brandTitle = previewBrandTitle;
    if (activeSimTrigger === 'lateArrival') {
      return {
        category: 'ATTENDANCE TEMPLATE · LATE ALERT',
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your clock-in exceeded the shift grace limit ({lateGrace} mins) on <strong>{currentActiveDay}-{curMon}</strong>. Shift start: {shiftStart}. Status logged as <strong>LATE</strong>.
          </span>
        ),
        footer: `${brandTitle} Attendance Alerts`,
        time: 'Template Preview'
      };
    }
    if (activeSimTrigger === 'missingPunch') {
      return {
        category: 'ATTENDANCE TEMPLATE · MISSING PUNCH',
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, only a single biometric punch was recorded on <strong>{currentActiveDay}-{curMon}</strong>. Status is logged as <strong>MISSING PUNCH (MP)</strong>. Please submit a regularization request in your Employee Portal if you completed your shift.
          </span>
        ),
        footer: `${brandTitle} Attendance Alerts`,
        time: 'Template Preview'
      };
    }
    if (activeSimTrigger === 'earlyLogout') {
      return {
        category: 'ATTENDANCE TEMPLATE · EARLY LOGOUT',
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your punch-out was recorded before scheduled shift completion (<strong>{shiftEnd}</strong>). Early tolerance buffer: {earlyGrace} mins. Status logged as <strong>EARLY LOGOUT</strong>.
          </span>
        ),
        footer: `${brandTitle} Attendance Alerts`,
        time: 'Template Preview'
      };
    }
    if (activeSimTrigger === 'absentToday') {
      return {
        category: 'ATTENDANCE TEMPLATE · ABSENT NOTICE',
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your recorded work duration on <strong>{currentActiveDay}-{curMon}</strong> was below the minimum shift threshold (&lt; {absentCeil.toFixed(1)} hrs). Status logged as <strong>ABSENT</strong>.
          </span>
        ),
        footer: `${brandTitle} Human Resources`,
        time: 'Template Preview'
      };
    }
    if (activeSimTrigger === 'halfDay') {
      return {
        category: 'ATTENDANCE TEMPLATE · HALF DAY (HD)',
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your attendance for <strong>{currentActiveDay}-{curMon}</strong> has been logged as <strong>HALF DAY (HD)</strong>. Check your Employee Portal for details.
          </span>
        ),
        footer: `${brandTitle} Attendance Alerts`,
        time: 'Template Preview'
      };
    }
    const heading = broadcastTitle.trim() || 'OFFICIAL DEALERSHIP ANNOUNCEMENT';
    const customTxt = broadcastBody.trim() || 'Dear staff, please note that quarterly workshop safety review and tool audit will commence tomorrow at 08:30 AM.';
    return {
      category: heading.toUpperCase(),
      body: (
        <span>
          Dear <strong>Employee</strong>, {customTxt}
        </span>
      ),
      footer: `${brandTitle} Executive Management`,
      time: 'Just now'
    };
  }, [activeSimTrigger, previewEmpName, previewBrandTitle, lateGrace, earlyGrace, shiftStart, shiftEnd, absentCeil, currentActiveDay, curMon, currentOrgKey, broadcastTitle, broadcastBody]);

  const statusVisual = useMemo(() => {
    if (!bridgeStatus.configured) {
      return { dot: '#94A3B8', textColor: '#475569', label: 'Not Configured' };
    }
    if (bridgeStatus.connected) {
      return {
        dot: '#16A34A',
        textColor: '#15803D',
        label: bridgeStatus.phone ? `Connected (+${bridgeStatus.phone})` : 'Connected'
      };
    }
    if (bridgeStatus.sessionStatus === 'UNREACHABLE') {
      return { dot: '#F59E0B', textColor: '#B45309', label: 'Bridge Offline / Waking Up' };
    }
    if (bridgeStatus.sessionStatus === 'SCAN_QR_CODE' || bridgeStatus.qrAvailable) {
      return { dot: '#F59E0B', textColor: '#B45309', label: 'Scan QR Required' };
    }
    return { dot: '#EF4444', textColor: '#B91C1C', label: bridgeStatus.sessionStatus || 'Disconnected' };
  }, [bridgeStatus]);

  return (
    <div id="admin-pane-whatsapp" className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-3 sm:p-4 md:p-6 pb-20" style={{ background: '#FFFBFB' }}>
      <div className="max-w-7xl mx-auto w-full space-y-4 sm:space-y-5">

        {/* TOP HEADER BANNER */}
        <div
          className="p-4 sm:p-5 md:p-6 rounded-3xl space-y-4"
          style={{
            background: '#FFFFFF',
            border: '1.5px solid #FECACA',
            boxShadow: '0 4px 18px rgba(220, 38, 38, 0.06)'
          }}
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2
                  className="font-extrabold text-slate-900 tracking-tight"
                  style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
                >
                  WhatsApp Triggers &amp; Notification Center
                </h2>
                <div
                  className="px-3 py-1 rounded-full flex items-center gap-2"
                  style={{ background: '#FFF5F5', border: '1px solid #FECACA' }}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${bridgeStatus.connected ? 'animate-pulse' : ''}`}
                    style={{ background: statusVisual.dot }}
                  ></span>
                  <strong className="text-[11px] font-bold leading-none" style={{ color: statusVisual.textColor }}>
                    {loading ? 'Checking...' : statusVisual.label}
                  </strong>
                </div>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Configure automatic WhatsApp attendance rules, end-of-day schedule &amp; broadcasts via the Baileys Bridge with random anti-ban pacing.
              </p>
            </div>

            {/* Quick Action Pills */}
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => setShowStaffDrawer((prev) => !prev)}
                className="px-3 py-1.5 rounded-xl flex items-center gap-2 text-left cursor-pointer"
                style={{ background: '#FFF5F5', border: '1px solid #FECACA' }}
              >
                <i className="fa-brands fa-whatsapp text-sm text-emerald-600"></i>
                <div className="leading-tight">
                  <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                    WHATSAPP ACTIVE STAFF
                  </div>
                  <div className="text-xs font-extrabold text-slate-900">
                    {loading ? '...' : `${subscriberStats.active} / ${subscriberStats.total}`}
                    {subscriberStats.optedOut > 0 ? ` (${subscriberStats.optedOut} off)` : ''}
                  </div>
                </div>
              </button>

              <div
                className="px-3.5 py-2 rounded-xl flex items-center gap-2"
                style={{ background: '#FFF5F5', border: '1px solid #FECACA' }}
              >
                <i className="fa-solid fa-paper-plane text-xs" style={{ color: '#DC2626' }}></i>
                <strong id="wa-stat-balance" className="text-xs font-bold text-slate-900 leading-none">
                  {quota.monthlyCount} / {monthlyLimit.toLocaleString()} Sent
                </strong>
              </div>

              {bridgeStatus.configured && (
                <div
                  className="px-3 py-2 rounded-xl flex items-center gap-2 text-[11px] font-mono font-bold text-slate-700"
                  style={{ background: '#F8FAFC', border: '1px solid #E2E8F0' }}
                >
                  <span>Today: {bridgeStatus.sentTodayCount}/{bridgeStatus.dailyMaxMessages}</span>
                  {bridgeStatus.queueLength > 0 && (
                    <span style={{ color: '#DC2626' }}>• Queue: {bridgeStatus.queueLength}</span>
                  )}
                </div>
              )}

              {canEditWhatsApp && !bridgeStatus.connected && (
                <button
                  type="button"
                  onClick={handleOpenQrModal}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                  style={{
                    background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                    color: '#FFFFFF',
                    border: '1px solid #B91C1C'
                  }}
                >
                  <i className="fa-solid fa-qrcode text-xs"></i>
                  <span>Link WhatsApp (QR)</span>
                </button>
              )}

              {canEditWhatsApp && bridgeStatus.connected && (
                <button
                  type="button"
                  disabled={isLoggingOut}
                  onClick={handleDisconnectSession}
                  className="px-3 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                >
                  <i className="fa-solid fa-link-slash text-xs"></i>
                  <span>{isLoggingOut ? 'Disconnecting...' : 'Disconnect'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={refreshing}
                onClick={() => loadStatus(true)}
                className="px-3 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                style={{ background: '#FFFFFF', color: '#334155', border: '1px solid #E2E8F0' }}
              >
                <i className={`fa-solid fa-arrows-rotate text-xs ${refreshing ? 'fa-spin' : ''}`}></i>
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {/* Expandable Staff Opt-In / Opt-Out Drawer (mirrors Subscribed Devices drawer) */}
          {showStaffDrawer && (
            <div className="pt-3" style={{ borderTop: '1px solid #FEE2E2' }}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Employee WhatsApp Status ({subscriberStats.active} Active • {subscriberStats.optedOut} Turned Off • {subscriberStats.missingPhone} No Mobile)
                </span>
                <button
                  type="button"
                  onClick={() => setShowStaffDrawer(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                >
                  Close
                </button>
              </div>
              {subscribers.length === 0 ? (
                <div className="text-xs text-slate-500 py-2">No active staff records found.</div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-48 overflow-y-auto custom-scrollbar">
                  {subscribers.map((sub) => (
                    <div
                      key={sub.empKey}
                      className="px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-xs"
                      style={{ background: '#FFFBFB', border: '1px solid #FEE2E2' }}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 truncate">{sub.name}</div>
                        <div className="text-[10.5px] text-slate-500 truncate">
                          {sub.phone ? `+${sub.phone}` : 'No mobile'} {sub.dept ? `• ${sub.dept}` : ''}
                        </div>
                      </div>
                      <span
                        className="px-2 py-0.5 rounded-full text-[9.5px] font-bold shrink-0"
                        style={
                          sub.enabled
                            ? { background: '#DCFCE7', color: '#15803D' }
                            : sub.optedOut
                              ? { background: '#FEF3C7', color: '#92400E' }
                              : { background: '#F1F5F9', color: '#64748B' }
                        }
                      >
                        {sub.enabled ? 'Active' : (sub.optedOut ? 'Off' : 'No Phone')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* FULL-WIDTH: PREDEFINED NOTIFICATION CRITERIA */}
        <div
          className="p-4 sm:p-5 rounded-3xl space-y-3"
          style={{
            background: '#FFFFFF',
            border: '1.5px solid #FECACA',
            borderTop: '4px solid #DC2626',
            boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
          }}
        >
          <div className="flex items-center justify-between gap-3 flex-wrap pb-2.5" style={{ borderBottom: '1px solid #FEE2E2' }}>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Predefined Notification Criteria
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Select which employee attendance statuses receive WhatsApp notifications and click Save Rules
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => switchAdminTab('rules')}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer"
                style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
              >
                <span>Rules</span>
                <i className="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>
              </button>
              <button
                type="button"
                disabled={savingRules || !canEditWhatsApp}
                onClick={handleSaveRules}
                className="px-3.5 py-1.5 rounded-lg text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                style={{ background: '#059669', border: '1px solid #047857' }}
              >
                {savingRules ? 'Saving...' : 'Save Rules'}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            {criteriaRows.map((row) => {
              const cfg = settings.criteria[row.key] || { enabled: false };
              const isBusy = sendingCritKey === row.key;
              const isPreviewing = activeSimTrigger === row.key;
              const isEnabled = Boolean(cfg.enabled);

              return (
                <div
                  key={row.key}
                  className="px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 transition"
                  style={{
                    background: isPreviewing ? '#FEF2F2' : '#FFFBFB',
                    border: isPreviewing ? '1.5px solid #DC2626' : '1px solid #FECACA'
                  }}
                >
                  <div className="min-w-0 flex-1 flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
                    <span className="text-xs font-extrabold text-slate-900 whitespace-nowrap">
                      {row.number}. {row.title}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0"
                      style={row.badgeStyle}
                    >
                      {row.badge}
                    </span>
                    <span className="hidden lg:inline text-[11px] text-slate-500 truncate">
                      {row.desc}
                    </span>
                  </div>

                  <div className="flex items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveSimTrigger(row.key)}
                      className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold cursor-pointer flex items-center gap-1"
                      style={
                        isPreviewing
                          ? { background: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                          : { background: '#FFFFFF', color: '#B91C1C', border: '1px solid #FECACA' }
                      }
                    >
                      <i className="fa-solid fa-eye text-[9px]"></i>
                      <span>Preview</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(sendingCritKey) || !canEditWhatsApp}
                      onClick={() => handleSendCriterionNow(row.key)}
                      className="px-2.5 py-1 rounded-lg text-[10.5px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      style={{ background: '#F1F5F9', color: '#1E293B', border: '1px solid #CBD5E1' }}
                    >
                      {isBusy ? 'Queuing...' : 'Send Now'}
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={isEnabled}
                      aria-label={`Allow automatic rule: ${row.title}`}
                      disabled={!canEditWhatsApp}
                      onClick={() => toggleCriterion(row.key)}
                      className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50"
                      style={{
                        background: isEnabled ? '#10B981' : '#CBD5E1'
                      }}
                    >
                      <span
                        className="inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform"
                        style={{
                          transform: isEnabled ? 'translateX(18px)' : 'translateX(3px)'
                        }}
                      />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 65 / 35 WORKSPACE: LEFT (Trigger Timing -> Saved Triggers -> 2-Col Broadcast) | RIGHT (Auto-Stretching Phone Preview) */}
        <div className="grid grid-cols-1 lg:grid-cols-[65fr_35fr] gap-5 items-stretch">

          {/* LEFT COLUMN (65%): Trigger Timing -> Saved Triggers -> Broadcast */}
          <div className="space-y-4 flex flex-col">

            {/* CARD 2: TRIGGER TIMING & DELIVERY SCHEDULE */}
            <div
              className="p-5 rounded-3xl space-y-4"
              style={{
                background: '#FFFFFF',
                border: '1.5px solid #FECACA',
                borderTop: '4px solid #DC2626',
                boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Trigger Timing &amp; Delivery Schedule
                    </h3>
                    <span
                      className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                      style={{
                        background: settings.schedule.triggerActive ? '#DCFCE7' : '#F8FAFC',
                        color: settings.schedule.triggerActive ? '#15803D' : '#64748B',
                        border: settings.schedule.triggerActive ? '1px solid #86EFAC' : '1px solid #CBD5E1'
                      }}
                    >
                      {settings.schedule.triggerActive ? 'Active' : 'Save Trigger to Activate'}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-slate-500 mt-0.5">
                    Choose when attendance alerts trigger and the delay (seconds) + random wait between each message
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingTrigger || !canEditWhatsApp}
                  onClick={handleSaveTrigger}
                  className="shrink-0 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', border: '1px solid #B91C1C' }}
                >
                  {savingTrigger ? 'Saving...' : 'Save Trigger'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1 whitespace-nowrap">
                    Trigger Mode
                  </label>
                  <select
                    value={settings.schedule.triggerMode}
                    disabled={!canEditWhatsApp}
                    onChange={(e) => updateScheduleField('triggerMode', e.target.value)}
                    className="w-full h-9 rounded-xl px-2.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 focus:outline-none"
                  >
                    <option value="scheduled_time">Scheduled Daily Time</option>
                    <option value="after_update_delay">After Attendance Update (Delay)</option>
                    <option value="immediate">Immediate (Real-Time)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1 whitespace-nowrap">
                    Message Delay (sec)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={3600}
                    placeholder="10"
                    disabled={!canEditWhatsApp}
                    value={settings.schedule.delaySeconds === 0 ? '0' : (settings.schedule.delaySeconds ?? '')}
                    onChange={(e) => updateScheduleField('delaySeconds', e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full h-9 rounded-xl px-2.5 text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-200 focus:outline-none"
                  />
                  <div className="text-[10px] text-slate-400 mt-1">
                    Waits {getTriggerDelaySeconds(settings.schedule)}s + random 0–10s per message
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1 whitespace-nowrap">
                    Scheduled Time (IST)
                  </label>
                  <input
                    type="time"
                    disabled={!canEditWhatsApp}
                    value={settings.schedule.scheduledTimeIst || ''}
                    onChange={(e) => updateScheduleField('scheduledTimeIst', e.target.value)}
                    className="w-full h-9 rounded-xl px-2.5 text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-200 focus:outline-none"
                  />
                  <div className="text-[10px] text-slate-400 mt-1">
                    {settings.schedule.triggerMode === 'scheduled_time'
                      ? (settings.schedule.scheduledTimeIst
                        ? `Starts daily from ${formatIstTime12h(settings.schedule.scheduledTimeIst)} IST`
                        : 'Select start time (IST) & click Save Trigger')
                      : 'Applies when Scheduled Daily Time is selected'}
                  </div>
                </div>
              </div>
            </div>

            {/* CARD 6: SAVED TRIGGERS (Stacked below Trigger Timing) */}
            <div
              id="wa-saved-triggers-card"
              className="p-5 rounded-3xl space-y-3"
              style={{
                background: '#FFFFFF',
                border: '1.5px solid #FECACA',
                borderTop: '4px solid #DC2626',
                boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <i className="fa-solid fa-clock-rotate-left text-xs" style={{ color: '#DC2626' }}></i>
                    <span>Saved Triggers</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Saved delivery timing schedules for WhatsApp alerts
                  </p>
                </div>
                <span
                  className="text-[10.5px] font-bold px-2.5 py-1 rounded-full shrink-0"
                  style={{
                    background: savedTriggers.length > 0 ? '#FEF2F2' : '#F8FAFC',
                    color: savedTriggers.length > 0 ? '#B91C1C' : '#64748B',
                    border: savedTriggers.length > 0 ? '1px solid #FECACA' : '1px solid #E2E8F0'
                  }}
                >
                  {savedTriggers.length} Saved
                </span>
              </div>

              {savedTriggers.length === 0 ? (
                <div className="p-4 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center">
                  <div className="text-xs font-semibold text-slate-600">No saved triggers yet</div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Set trigger timing above and click Save Trigger to keep it here.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                  {savedTriggers.map((trig) => {
                    const trigDelaySecs = getTriggerDelaySeconds(trig);
                    const meta = getTriggerModeMeta(trig.triggerMode, trigDelaySecs, trig.scheduledTimeIst);
                    const isActive = Boolean(settings.schedule.triggerActive && isSameTriggerConfig(trig, settings.schedule));
                    const isDeleting = deletingTriggerId === trig.id;
                    return (
                      <div
                        key={trig.id}
                        className="px-3 py-2 rounded-2xl flex items-center justify-between gap-2.5"
                        style={{
                          background: isActive ? '#FEF2F2' : '#F8FAFC',
                          border: isActive ? '1px solid #FCA5A5' : '1px solid #E2E8F0'
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-slate-900">
                              {meta.label}
                            </span>
                            {isActive && (
                              <span
                                className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full"
                                style={{ background: '#DCFCE7', color: '#15803D', border: '1px solid #86EFAC' }}
                              >
                                Active
                              </span>
                            )}
                            <span className="text-[11px] font-semibold text-slate-600">
                              • {meta.detail}
                            </span>
                          </div>
                          {trig.savedAt && (
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              Saved {formatDispatchTimestamp(trig.savedAt)}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!isActive && (
                            <button
                              type="button"
                              disabled={!canEditWhatsApp || savingTrigger}
                              onClick={() => handleApplySavedTrigger(trig)}
                              className="px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              style={{
                                background: '#FFFFFF',
                                color: '#334155',
                                border: '1px solid #CBD5E1'
                              }}
                              title="Use this trigger timing"
                            >
                              Apply
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!canEditWhatsApp || isDeleting}
                            onClick={() => handleDeleteTrigger(trig.id)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer flex items-center gap-1 disabled:opacity-50"
                            style={{
                              background: '#FEF2F2',
                              color: '#DC2626',
                              border: '1px solid #FECACA'
                            }}
                            title="Delete saved trigger"
                          >
                            <i className={`fa-solid ${isDeleting ? 'fa-spinner fa-spin' : 'fa-trash-can'} text-[10px]`}></i>
                            <span>{isDeleting ? 'Deleting...' : 'Delete'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* CARD 3: ANNOUNCEMENTS / BROADCASTS (2-Row Compact Layout) */}
            <form
              onSubmit={handleSendBroadcast}
              className="p-5 rounded-3xl space-y-3"
              style={{
                background: '#FFFFFF',
                border: '1.5px solid #FECACA',
                borderTop: '4px solid #DC2626',
                boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
              }}
            >
              <div className="flex items-start justify-between gap-2 pb-2" style={{ borderBottom: '1px solid #FEE2E2' }}>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Announcements / Broadcasts
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Queue paced WhatsApp alerts (15–25s interval) to all or a filtered staff group
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSimTrigger('broadcast')}
                  className="px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer flex items-center gap-1 shrink-0"
                  style={
                    activeSimTrigger === 'broadcast'
                      ? { background: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                      : { background: '#FFFFFF', color: '#B91C1C', border: '1px solid #FECACA' }
                  }
                >
                  <i className="fa-solid fa-eye text-[9px]"></i>
                  <span>Preview</span>
                </button>
              </div>

              {/* 2-Column Broadcast Body: Left = Target Audience + Heading stacked; Right = Message box next to them */}
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_1.25fr] gap-3 items-stretch">
                <div className="space-y-2.5 flex flex-col justify-between">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Target Audience
                    </label>
                    <select
                      value={targetType}
                      onChange={(e) => setTargetType(e.target.value)}
                      className="w-full rounded-xl px-3 py-2 text-[13px] font-medium text-slate-900 bg-slate-50 border border-slate-200 focus:outline-none"
                    >
                      <option value="all">All Active Staff ({subscriberStats.total > 0 ? subscriberStats.active : activeStaff.length})</option>
                      <option value="admins">Admins Only</option>
                      <option value="role">Specific Role</option>
                      <option value="dept">Specific Department</option>
                      <option value="location">Specific Location / Branch</option>
                      <option value="employee">Specific Employee</option>
                    </select>
                  </div>

                  {targetType === 'role' && (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Select Role</label>
                      <select
                        value={targetRole}
                        onChange={(e) => setTargetRole(e.target.value)}
                        className="w-full rounded-xl px-3 py-2 text-[13px] text-slate-900 bg-slate-50 border border-slate-200"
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
                      <label className="block text-xs font-bold text-slate-700 mb-1">Select Department</label>
                      <select
                        value={targetDept}
                        onChange={(e) => setTargetDept(e.target.value)}
                        className="w-full rounded-xl px-3 py-2 text-[13px] text-slate-900 bg-slate-50 border border-slate-200"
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
                      <label className="block text-xs font-bold text-slate-700 mb-1">Select Location / Branch</label>
                      <select
                        value={targetLocation}
                        onChange={(e) => setTargetLocation(e.target.value)}
                        className="w-full rounded-xl px-3 py-2 text-[13px] text-slate-900 bg-slate-50 border border-slate-200"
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
                      <label className="block text-xs font-bold text-slate-700 mb-1">Select Employee</label>
                      <select
                        value={targetEmpKey}
                        onChange={(e) => setTargetEmpKey(e.target.value)}
                        className="w-full rounded-xl px-3 py-2 text-[13px] text-slate-900 bg-slate-50 border border-slate-200"
                      >
                        <option value="">-- Choose Employee ({employeeSelectOptions.length}) --</option>
                        {employeeSelectOptions.map((emp) => (
                          <option key={emp.empKey} value={emp.empKey}>
                            {emp.name}{emp.phone ? ` (${emp.phone})` : ' (No Phone)'}{emp.dept ? ` - ${emp.dept}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Announcement Heading
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={broadcastTitle}
                      onChange={(e) => setBroadcastTitle(e.target.value)}
                      placeholder="e.g. Shift Reminder - Yash Honda"
                      className="w-full rounded-xl px-3 py-2 text-[13px] text-slate-900 bg-slate-50 border border-slate-200 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Right side next to Target Audience + Heading: Announcements Message Box */}
                <div className="flex flex-col">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Message
                  </label>
                  <textarea
                    rows={3}
                    maxLength={800}
                    value={broadcastBody}
                    onChange={(e) => setBroadcastBody(e.target.value)}
                    placeholder="Enter WhatsApp announcement message..."
                    className="w-full flex-1 min-h-[88px] rounded-xl px-3 py-2 text-[13px] text-slate-900 bg-slate-50 border border-slate-200 focus:outline-none"
                    style={{ resize: 'vertical' }}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={isBroadcasting || !canEditWhatsApp}
                  className="py-2.5 px-5 rounded-xl text-[13px] font-bold text-white transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  style={{
                    background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                    border: '1px solid #B91C1C',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                  }}
                >
                  <i className={`fa-solid ${isBroadcasting ? 'fa-spinner fa-spin' : 'fa-paper-plane'}`}></i>
                  <span>{isBroadcasting ? 'Queuing Broadcast...' : 'Send WhatsApp Broadcast Now'}</span>
                </button>
              </div>
            </form>

          </div>

          {/* RIGHT COLUMN (35%): Auto-Stretching Interactive Smartphone Preview */}
          <div className="h-full flex flex-col">

            {/* CARD 4: INTERACTIVE SMARTPHONE SIMULATOR + REAL TEST */}
            <div
              className="rounded-3xl overflow-hidden flex flex-col flex-1 h-full"
              style={{
                background: '#FFFFFF',
                border: '2px solid #FECACA',
                boxShadow: '0 14px 34px rgba(220, 38, 38, 0.10)'
              }}
            >
              <div
                className="px-4 py-2 flex items-center justify-between text-[11px]"
                style={{ background: '#991B1B', color: '#FEE2E2', borderBottom: '1px solid rgba(255,255,255,0.12)' }}
              >
                <span className="font-bold font-mono">09:41</span>
                <div className="flex items-center gap-1.5 text-xs">
                  <i className="fa-solid fa-signal text-[10px]"></i>
                  <i className="fa-solid fa-wifi text-[10px]"></i>
                  <i className="fa-solid fa-battery-full" style={{ color: '#FFFFFF' }}></i>
                </div>
              </div>

              <div
                className="px-4 py-3 text-white flex items-center justify-between"
                style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)' }}
              >
                <div className="flex items-center gap-2.5">
                  <i className="fa-solid fa-arrow-left text-xs" style={{ color: '#FEE2E2' }}></i>
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center font-extrabold text-xs"
                    style={{ background: '#FFFFFF', color: '#DC2626' }}
                  >
                    {previewBrandInitials}
                  </div>
                  <div className="leading-tight">
                    <div className="text-xs font-bold flex items-center gap-1 text-white">
                      <span>{previewBrandTitle} Alerts</span>
                      <i className="fa-solid fa-circle-check text-[10px]" style={{ color: '#FECACA' }}></i>
                    </div>
                    <span className="text-[9.5px] font-mono" style={{ color: '#FEE2E2' }}>
                      {bridgeStatus.connected && bridgeStatus.phone ? `+${bridgeStatus.phone}` : 'Render WhatsApp Bridge'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <div
                    className="inline-flex items-center rounded-lg p-0.5 text-[10px] font-bold"
                    style={{ background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(255,255,255,0.2)' }}
                    title="Switch preview brand between Hairport and Yash Honda"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewBrandMode('HP')}
                      className="px-2 py-0.5 rounded-md cursor-pointer transition"
                      style={
                        previewBrandTitle === 'Hairport'
                          ? { background: '#FFFFFF', color: '#B91C1C' }
                          : { color: '#FEE2E2' }
                      }
                    >
                      Hairport
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewBrandMode('YH')}
                      className="px-2 py-0.5 rounded-md cursor-pointer transition"
                      style={
                        previewBrandTitle === 'Yash Honda'
                          ? { background: '#FFFFFF', color: '#B91C1C' }
                          : { color: '#FEE2E2' }
                      }
                    >
                      Yash Honda
                    </button>
                  </div>
                </div>
              </div>

              <div
                className="p-4 flex-1 min-h-[240px] flex flex-col justify-center space-y-3 relative overflow-hidden"
                style={{ background: '#FFF5F5' }}
              >
                <div className="text-center my-0.5">
                  <span
                    className="px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold"
                    style={{ background: '#FFFFFF', color: '#B91C1C', border: '1px solid #FECACA' }}
                  >
                    TODAY
                  </span>
                </div>

                <div
                  className="self-start w-full max-w-[95%] rounded-2xl rounded-tl-xs p-3.5 text-xs space-y-2"
                  style={{ background: '#FFFFFF', color: '#0F172A', border: '1px solid #FECACA', boxShadow: '0 2px 10px rgba(220, 38, 38, 0.06)' }}
                >
                  <div className="flex items-center gap-1.5 pb-1 text-[10px] font-mono font-bold uppercase tracking-wider" style={{ borderBottom: '1px solid #FEE2E2', color: '#DC2626' }}>
                    <i className="fa-solid fa-shield-halved"></i>
                    <span>{simContent.category}</span>
                  </div>
                  <p className="text-[13px] leading-relaxed font-sans text-slate-800">
                    {simContent.body}
                  </p>
                  <p className="text-xs leading-snug font-sans italic text-slate-500">
                    {previewHrContactLine}
                  </p>
                  <div className="pt-1 text-[9px] font-mono text-slate-400 flex items-center justify-between" style={{ borderTop: '1px solid #FEE2E2' }}>
                    <span>{simContent.footer}</span>
                    <div className="flex items-center gap-1 text-slate-400">
                      <span>{simContent.time}</span>
                      <i className="fa-solid fa-check-double text-[10px]" style={{ color: '#DC2626' }}></i>
                    </div>
                  </div>
                </div>
              </div>

              {/* Send Real Test */}
              <div className="p-3.5 space-y-2" style={{ background: '#FFFFFF', borderTop: '1.5px solid #FECACA' }}>
                <div className="text-[10.5px] font-bold text-slate-800 flex items-center justify-between">
                  <span>Send Real Test to Your Mobile</span>
                  <span
                    className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full"
                    style={{
                      background: bridgeStatus.connected ? '#ECFDF5' : '#FEF2F2',
                      color: bridgeStatus.connected ? '#047857' : '#DC2626',
                      border: bridgeStatus.connected ? '1px solid #A7F3D0' : '1px solid #FECACA'
                    }}
                  >
                    {bridgeStatus.connected ? 'Live Bridge' : 'Offline'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    value={testPhone}
                    onChange={(e) => setTestPhone(e.target.value)}
                    placeholder="+91 XXXXX XXXXX"
                    className="flex-1 rounded-xl px-2.5 py-1.5 text-xs font-mono text-slate-900 focus:outline-none"
                    style={{ background: '#FFFBFB', border: '1px solid #FECACA' }}
                  />
                  <button
                    type="button"
                    disabled={isSendingTest || !canEditWhatsApp}
                    onClick={handleSendTest}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                    style={{
                      background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                      color: '#FFFFFF',
                      border: '1px solid #B91C1C'
                    }}
                  >
                    <i className={`fa-solid ${isSendingTest ? 'fa-spinner fa-spin' : 'fa-paper-plane'} text-[10px]`}></i>
                    <span>{isSendingTest ? 'Sending...' : 'Send Test'}</span>
                  </button>
                </div>
              </div>
            </div>

          </div>
        </div>

        {/* FULL-WIDTH: LIVE WHATSAPP DISPATCH LOG (Single-Row Across Full Width) */}
        <div
          className="p-5 rounded-3xl space-y-3 w-full"
          style={{
            background: '#FFFFFF',
            border: '1.5px solid #FECACA',
            borderTop: '4px solid #DC2626',
            boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
          }}
        >
          <div className="flex items-center justify-between pb-2.5 gap-3 flex-wrap" style={{ borderBottom: '1px solid #FEE2E2' }}>
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="flex items-center gap-2">
                <i className="fa-solid fa-clock-rotate-left text-xs text-red-600"></i>
                <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                  Live WhatsApp Dispatch Log
                </h4>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] font-bold">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                  Total Sent: {quota.monthlyCount}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200">
                  Sent Today: {quota.dailyCount} / {bridgeStatus.dailyMaxMessages || 50}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Quota Remaining: {Math.max(0, monthlyLimit - quota.monthlyCount).toLocaleString()}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => loadStatus(true)}
                className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold cursor-pointer"
                style={{ background: '#F8FAFC', color: '#334155', border: '1px solid #E2E8F0' }}
              >
                Refresh
              </button>
              {canEditWhatsApp && (
                <button
                  type="button"
                  onClick={handleClearLog}
                  className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold cursor-pointer"
                  style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                >
                  Clear Log
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left text-[10.5px]">
              <thead>
                <tr className="border-b border-slate-100 text-[9.5px] font-mono text-slate-400 uppercase whitespace-nowrap">
                  <th className="py-1.5 pr-3">Ref ID</th>
                  <th className="py-1.5 pr-3">Timestamp</th>
                  <th className="py-1.5 pr-3">Recipient</th>
                  <th className="py-1.5 pr-3">Trigger Type</th>
                  <th className="py-1.5 pr-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[10.5px]">
                {!logs.length ? (
                  <tr>
                    <td colSpan="5" className="py-5 text-center text-xs text-slate-400">
                      No WhatsApp alerts dispatched yet.
                    </td>
                  </tr>
                ) : (
                  logs.map((l, idx) => (
                    <tr key={l.id || idx} className="hover:bg-slate-50/80 transition whitespace-nowrap">
                      <td className="py-1.5 pr-3 text-slate-500 font-bold whitespace-nowrap">{l.id || l.refId}</td>
                      <td className="py-1.5 pr-3 text-slate-400 whitespace-nowrap">{formatDispatchTimestamp(l.timestamp)}</td>
                      <td className="py-1.5 pr-3 font-sans font-semibold text-slate-800 whitespace-nowrap">{l.recipient}</td>
                      <td className="py-1.5 pr-3 font-sans text-slate-600 whitespace-nowrap">{l.type}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap" title={l.errorText || ''}>
                        {l.status === 'Failed' ? (
                          <span className="text-red-600 font-bold inline-flex items-center gap-1">
                            <i className="fa-solid fa-triangle-exclamation text-[9px]"></i> Failed
                          </span>
                        ) : l.status === 'Queued' ? (
                          <span className="text-amber-600 font-bold inline-flex items-center gap-1">
                            <i className="fa-solid fa-hourglass-half text-[9px]"></i> Queued
                          </span>
                        ) : (
                          <span className="text-emerald-600 font-bold inline-flex items-center gap-1">
                            <i className="fa-solid fa-check-double text-[9px]"></i> {l.status || 'Delivered'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Live QR Code Pairing Modal */}
      {qrModalOpen && (
        <ModalPortal>
        <div
          className="fixed inset-0 flex items-center justify-center p-4"
          style={{ background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', zIndex: 9999 }}
          onClick={() => setQrModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl p-6 space-y-4 text-center"
            style={{ background: '#FFFFFF', border: '1.5px solid #FECACA', boxShadow: '0 24px 48px rgba(0, 0, 0, 0.22)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-slate-900 font-extrabold text-sm">
                <i className="fa-brands fa-whatsapp text-emerald-600 text-base"></i>
                <span>Link WhatsApp Business / HR Phone</span>
              </div>
              <button
                type="button"
                onClick={() => setQrModalOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Close QR Modal"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Open WhatsApp on your phone → <strong>Settings</strong> → <strong>Linked Devices</strong> → <strong>Link a Device</strong> and scan below:
            </p>

            <div className="flex items-center justify-center py-2">
              {qrLoading ? (
                <div className="w-64 h-64 rounded-2xl flex flex-col items-center justify-center gap-2 text-xs text-slate-500" style={{ background: '#FFFBFB', border: '1px dashed #FECACA' }}>
                  <i className="fa-solid fa-spinner fa-spin text-lg text-red-600"></i>
                  <span>Connecting to Render WhatsApp Bridge...</span>
                </div>
              ) : qrError ? (
                <div className="w-64 h-64 rounded-2xl p-4 flex flex-col items-center justify-center gap-2 text-xs text-amber-800" style={{ background: '#FFFBEB', border: '1px solid #FDE68A' }}>
                  <i className="fa-solid fa-clock text-lg"></i>
                  <span>{qrError}</span>
                </div>
              ) : qrDataUrl ? (
                <div className="p-3 rounded-2xl bg-white border border-slate-200 shadow-sm">
                  <img src={qrDataUrl} alt="WhatsApp QR Code" className="w-60 h-60 block" />
                </div>
              ) : (
                <div className="w-64 h-64 rounded-2xl p-4 flex flex-col items-center justify-center gap-2 text-xs text-slate-500" style={{ background: '#F8FAFC', border: '1px dashed #CBD5E1' }}>
                  <i className="fa-solid fa-spinner fa-spin text-lg text-slate-600"></i>
                  <span>Waiting for QR ({qrStateLabel || 'STARTING'})...</span>
                </div>
              )}
            </div>

            <p className="text-[11px] text-slate-400">
              Auto-refreshes every 3 seconds. Session backs up automatically to PostgreSQL so Render restarts stay linked.
            </p>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}
