import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { MONTHS, friendlyLocName } from '../../utils/constants';
import {
  fetchWhatsAppStatus,
  fetchWhatsAppQr,
  controlWhatsAppSession,
  saveWhatsAppConfig,
  sendWhatsAppDispatch,
  clearWhatsAppLogs
} from '../../api/apiClient';

const DEFAULT_TRIGGERS = {
  late: true,
  early: false,
  absent: false,
  payslip: false
};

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
    dailyMaxMessages: 50,
    bridgeError: null
  });
  const [triggers, setTriggers] = useState(DEFAULT_TRIGGERS);
  const [monthlyLimit, setMonthlyLimit] = useState(1000);
  const [quota, setQuota] = useState({ dailyCount: 0, monthlyCount: 0 });
  const [logs, setLogs] = useState([]);

  const [activeSimTrigger, setActiveSimTrigger] = useState('late');
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastTargetType, setBroadcastTargetType] = useState('all');
  const [broadcastDept, setBroadcastDept] = useState('');
  const [broadcastLoc, setBroadcastLoc] = useState('');
  const [broadcastEmpKey, setBroadcastEmpKey] = useState('');

  const [testPhone, setTestPhone] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [runningTriggerKey, setRunningTriggerKey] = useState(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // QR Modal state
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
          dailyMaxMessages: Number(res.dailyMaxMessages || res.config?.dailyLimit || 50),
          bridgeError: res.bridgeError || null
        });
        if (res.config?.triggers) {
          setTriggers({ ...DEFAULT_TRIGGERS, ...res.config.triggers });
        }
        if (res.config?.monthlyLimit) {
          setMonthlyLimit(Number(res.config.monthlyLimit));
        }
        if (res.quota) {
          setQuota({
            dailyCount: Number(res.quota.dailyCount || 0),
            monthlyCount: Number(res.quota.monthlyCount || 0)
          });
        }
        if (Array.isArray(res.logs)) {
          setLogs(res.logs);
        }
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

  // Derive dynamic threshold values from rules context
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

  const toggleTrigger = async (key) => {
    if (!canEditWhatsApp) {
      toast('Permission denied: Only Admin/Owner or permitted users can edit WhatsApp triggers.', 'error');
      return;
    }
    const prevTriggers = { ...triggers };
    const nextTriggers = { ...triggers, [key]: !triggers[key] };
    setTriggers(nextTriggers);

    const nameMap = {
      late: 'Late Arrival Alert',
      early: 'Early Logout Alert',
      absent: 'Absent Alert',
      payslip: 'Monthly Attendance Summary'
    };

    try {
      const res = await saveWhatsAppConfig({ orgKey, triggers: nextTriggers });
      if (res && res.ok) {
        if (res.config?.triggers) setTriggers({ ...DEFAULT_TRIGGERS, ...res.config.triggers });
        toast(`${nameMap[key] || key} ${nextTriggers[key] ? 'Enabled' : 'Disabled'}`, nextTriggers[key] ? 'success' : 'info');
      } else {
        setTriggers(prevTriggers);
        toast((res && (res.error || res.message)) || 'Failed to save trigger preference.', 'error');
      }
    } catch (err) {
      setTriggers(prevTriggers);
      toast(err.message || 'Failed to save trigger preference.', 'error');
    }
  };

  const handleOpenQrModal = () => {
    if (!bridgeStatus.configured) {
      toast('Set WA_BRIDGE_URL and WHATSAPP_BRIDGE_SECRET in backend .env after deploying whatsapp-bridge on Render.', 'warning');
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
    const brandTitle = currentOrgKey === 'yash' ? 'Yash Honda' : 'Yash Honda';
    if (activeSimTrigger === 'late') {
      return `Dear ${previewEmpName}, your clock-in exceeded the shift grace limit (${lateGrace} mins) on ${currentActiveDay}-${curMon}. Shift start: ${shiftStart}. Status logged as LATE.`;
    }
    if (activeSimTrigger === 'early') {
      return `Dear ${previewEmpName}, your punch-out was recorded before scheduled shift completion (${shiftEnd}) on ${currentActiveDay}-${curMon}. Early tolerance buffer: ${earlyGrace} mins.`;
    }
    if (activeSimTrigger === 'absent') {
      return `Dear ${previewEmpName}, your recorded work duration on ${currentActiveDay}-${curMon} was below the minimum shift threshold (< ${absentCeil.toFixed(1)} hrs). Status logged as ABSENT.`;
    }
    if (activeSimTrigger === 'payslip') {
      return `Dear ${previewEmpName}, your monthly attendance summary for ${curMon} is ready to view and download in Employee Portal.`;
    }
    const customTxt = broadcastText.trim() || 'Dear staff, please note that quarterly workshop safety review and tool audit will commence tomorrow at 08:30 AM.';
    return `Dear Employee, [${brandTitle} Announcement]: ${customTxt}`;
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
    if (!bridgeStatus.configured) {
      toast('Deploy whatsapp-bridge on Render and set WA_BRIDGE_URL first.', 'error');
      return;
    }
    if (!bridgeStatus.connected) {
      toast('Link WhatsApp via QR code first before sending messages.', 'error');
      return;
    }

    const typeMap = {
      late: 'Late Alert',
      early: 'Early Logout',
      absent: 'Absent Alert',
      payslip: 'Monthly Attendance Summary',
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

  const handleRunTriggerNow = async (triggerKey) => {
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    if (!bridgeStatus.configured || !bridgeStatus.connected) {
      toast('Link WhatsApp via QR code first before dispatching alerts.', 'error');
      return;
    }

    setRunningTriggerKey(triggerKey);
    try {
      const res = await sendWhatsAppDispatch({
        orgKey,
        mode: 'trigger',
        triggerKey
      });
      if (res && res.ok) {
        if (Array.isArray(res.logs)) setLogs(res.logs);
        if (res.quota) setQuota(res.quota);
        toast(res.message || 'Trigger alerts processed.', res.queued > 0 ? 'success' : 'info');
      } else {
        toast((res && (res.error || res.message)) || 'Failed to run WhatsApp trigger.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Failed to run WhatsApp trigger.', 'error');
    } finally {
      setRunningTriggerKey(null);
    }
  };

  const handleBroadcast = async () => {
    if (!canEditWhatsApp) {
      toast('Permission denied.', 'error');
      return;
    }
    const txt = broadcastText.trim();
    if (!txt) {
      toast('Please enter announcement message text to broadcast.', 'error');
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
        text: txt,
        targetType: broadcastTargetType,
        targetDept: broadcastDept,
        targetLocation: broadcastLoc,
        targetEmpKey: broadcastEmpKey
      });
      if (res && res.ok) {
        if (Array.isArray(res.logs)) setLogs(res.logs);
        if (res.quota) setQuota(res.quota);
        toast(res.message || `Broadcast queued (${res.queued} staff).`, 'success');
      } else {
        toast((res && (res.error || res.message)) || 'Broadcast dispatch failed.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Broadcast dispatch failed.', 'error');
    } finally {
      setIsBroadcasting(false);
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

  // Smartphone dynamic simulator content
  const simContent = useMemo(() => {
    const brandTitle = currentOrgKey === 'yash' ? 'Yash Honda' : 'AutoDealership Suite';
    if (activeSimTrigger === 'late') {
      return {
        category: 'ATTENDANCE TEMPLATE · LATE ALERT',
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your clock-in exceeded the shift grace limit ({lateGrace} mins) on <strong>{currentActiveDay}-{curMon}</strong>. Shift start: {shiftStart}. Status logged as <strong>LATE</strong>.
          </span>
        ),
        footer: `${brandTitle} Attendance Alerts`,
        time: 'Template Preview',
        btn1: 'View in Employee Portal',
        btn2: 'Request Punch Regularisation'
      };
    }
    if (activeSimTrigger === 'early') {
      return {
        category: 'ATTENDANCE TEMPLATE · EARLY LOGOUT',
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your punch-out was recorded before scheduled shift completion (<strong>{shiftEnd}</strong>). As per dealership attendance policy, your attendance for <strong>{currentActiveDay}-{curMon}</strong> <strong>has been marked as an EARLY LOGOUT</strong>. Early tolerance buffer: {earlyGrace} mins.
          </span>
        ),
        footer: `${brandTitle} Attendance Alerts`,
        time: 'Template Preview',
        btn1: 'View Daily Punch Register',
        btn2: 'Supervisor Acknowledgment'
      };
    }
    if (activeSimTrigger === 'absent') {
      return {
        category: 'ATTENDANCE TEMPLATE · ABSENT NOTICE',
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your recorded work duration on <strong>{currentActiveDay}-{curMon}</strong> was below the minimum shift threshold (&lt; {absentCeil.toFixed(1)} hrs). Status logged as <strong>ABSENT</strong>. Please submit a regularization request if applicable.
          </span>
        ),
        footer: `${brandTitle} Human Resources`,
        time: 'Template Preview',
        btn1: 'Submit Attendance Change Request',
        btn2: 'Contact HR Desk'
      };
    }
    if (activeSimTrigger === 'payslip') {
      return {
        category: `${brandTitle.toUpperCase()} ATTENDANCE DESK`,
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your monthly attendance summary for <strong>{curMon}</strong> is ready to view and download.
          </span>
        ),
        footer: `${brandTitle} HR & Attendance Desk`,
        time: '10:00 AM',
        btn1: 'View Attendance Summary (PDF)',
        btn2: 'Report Discrepancy'
      };
    }
    const customTxt = broadcastText.trim() || 'Dear staff, please note that quarterly workshop safety review and tool audit will commence tomorrow at 08:30 AM.';
    return {
      category: 'OFFICIAL DEALERSHIP ANNOUNCEMENT',
      body: (
        <span>
          Dear <strong>Employee</strong>, [Announcement]: {customTxt}
        </span>
      ),
      footer: `${brandTitle} Executive Management`,
      time: 'Just now',
      btn1: 'Acknowledge Announcement',
      btn2: 'Contact Front Desk'
    };
  }, [activeSimTrigger, previewEmpName, lateGrace, earlyGrace, shiftStart, shiftEnd, absentCeil, currentActiveDay, curMon, currentOrgKey, broadcastText]);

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
    <div id="admin-pane-whatsapp" className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-4 md:p-6" style={{ background: '#FFFBFB' }}>
      <div className="max-w-7xl mx-auto w-full space-y-6">

        {/* Header Banner & Real-Time Render Bridge Status Capsule */}
        <div
          className="p-5 md:p-6 pr-12 rounded-3xl flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
          style={{
            background: '#FFFFFF',
            border: '1.5px solid #FECACA',
            boxShadow: '0 4px 18px rgba(220, 38, 38, 0.06)'
          }}
        >
          <div className="flex items-center gap-4">
            <div>
              <h2
                className="font-extrabold text-slate-900 tracking-tight"
                style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
              >
                WhatsApp Alerts
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Render-hosted Baileys WhatsApp Bridge with 15–25s anti-ban paced delivery &amp; QR session backup.
              </p>
            </div>
          </div>

          {/* Live Status & QR Controls */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <div
              className="px-3.5 py-1.5 rounded-xl flex items-center gap-2"
              style={{ background: '#FFF5F5', border: '1px solid #FECACA' }}
            >
              <span
                className={`w-2 h-2 rounded-full ${bridgeStatus.connected ? 'animate-pulse' : ''}`}
                style={{ background: statusVisual.dot }}
              ></span>
              <strong className="text-xs font-bold leading-none" style={{ color: statusVisual.textColor }}>
                {loading ? 'Checking...' : statusVisual.label}
              </strong>
            </div>

            <div
              className="px-3.5 py-1.5 rounded-xl flex items-center gap-2"
              style={{ background: '#FFF5F5', border: '1px solid #FECACA' }}
            >
              <i className="fa-solid fa-paper-plane text-xs" style={{ color: '#DC2626' }}></i>
              <strong id="wa-stat-balance" className="text-xs font-bold text-slate-900 leading-none">
                {quota.monthlyCount} / {monthlyLimit.toLocaleString()} Sent
              </strong>
            </div>

            {bridgeStatus.configured && (
              <div
                className="px-3 py-1.5 rounded-xl flex items-center gap-2 text-[11px] font-mono font-bold text-slate-700"
                style={{ background: '#F8FAFC', border: '1px solid #E2E8F0' }}
                title="Daily anti-ban cap & current bridge queue"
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
                className="px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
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
                className="px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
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
              className="px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              style={{ background: '#FFFFFF', color: '#334155', border: '1px solid #E2E8F0' }}
            >
              <i className={`fa-solid fa-arrows-rotate text-xs ${refreshing ? 'fa-spin' : ''}`}></i>
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Setup Banner when WA_BRIDGE_URL is not configured yet */}
        {!loading && !bridgeStatus.configured && (
          <div
            className="p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            style={{ background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }}
          >
            <div className="space-y-0.5">
              <div className="font-bold flex items-center gap-2">
                <i className="fa-solid fa-cloud-arrow-up"></i>
                <span>Render WhatsApp Bridge Not Connected Yet</span>
              </div>
              <p className="text-[11px] opacity-90">
                Deploy the <code className="font-mono font-bold">whatsapp-bridge/</code> service on Render Free Tier using <code className="font-mono font-bold">render.yaml</code>, then set <code className="font-mono font-bold">WA_BRIDGE_URL</code> and <code className="font-mono font-bold">WHATSAPP_BRIDGE_SECRET</code> in your backend environment.
              </p>
            </div>
          </div>
        )}

        {/* 2-Column Responsive Layout: Left (Alerts & Broadcast) | Right (Phone Preview) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

          {/* LEFT COLUMN (7 Cols): Automated Alerts & Broadcast */}
          <div className="lg:col-span-7 space-y-6">

            {/* Card 2: Autonomous Attendance Event Triggers (Synced with Rules) */}
            <div
              className="p-5 md:p-6 rounded-3xl space-y-4"
              style={{
                background: '#FFFFFF',
                border: '1.5px solid #FECACA',
                borderTop: '4px solid #DC2626',
                boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
              }}
            >
              <div className="flex items-center justify-between pb-3 flex-wrap gap-2" style={{ borderBottom: '1px solid #FEE2E2' }}>
                <div className="flex items-center gap-2.5">
                  <span
                    className="w-8 h-8 rounded-xl flex items-center justify-center text-sm font-bold"
                    style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  >
                    <i className="fa-solid fa-bolt"></i>
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Automated Trigger Matrix</h3>
                    <p className="text-[11px] text-slate-500">Rules &amp; threshold engine governing WhatsApp attendance dispatches</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => switchAdminTab('rules')}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer"
                  style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                >
                  <span>Rules Engine</span>
                  <i className="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>
                </button>
              </div>

              <div className="space-y-3">
                {[
                  {
                    key: 'late',
                    title: 'Late Arrival Alert',
                    badge: `Grace: ${lateGrace} mins`,
                    desc: `Fires when clock-in exceeds shift start (${shiftStart}) by more than ${lateGrace}m grace.`,
                    icon: 'fa-clock-rotate-left'
                  },
                  {
                    key: 'early',
                    title: 'Early Logout Alert',
                    badge: `Tolerance: ${earlyGrace} mins`,
                    desc: `Fires when clock-out is recorded before scheduled end time (${shiftEnd}).`,
                    icon: 'fa-person-walking-dashed-line-arrow-right'
                  },
                  {
                    key: 'absent',
                    title: 'Absent Notification',
                    badge: `< ${absentCeil.toFixed(1)}h Worked`,
                    desc: `Notifies staff when worked duration is below minimum threshold (< ${absentCeil.toFixed(1)}h).`,
                    icon: 'fa-user-xmark'
                  },
                  {
                    key: 'payslip',
                    title: 'Monthly Attendance Summary',
                    badge: 'Monthly Cycle',
                    desc: 'Dispatches personalized notice that monthly attendance summary is ready in Employee Portal.',
                    icon: 'fa-file-lines'
                  }
                ].map((item) => {
                  const isEnabled = Boolean(triggers?.[item.key]);
                  const isPreviewing = activeSimTrigger === item.key;
                  const isRunning = runningTriggerKey === item.key;

                  return (
                    <div
                      key={item.key}
                      className="p-4 rounded-2xl transition flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
                      style={{
                        background: isPreviewing ? '#FEF2F2' : '#FFFBFB',
                        border: isPreviewing ? '1.5px solid #DC2626' : '1px solid #FECACA'
                      }}
                    >
                      <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold shrink-0"
                          style={{
                            background: isEnabled ? '#FEF2F2' : '#F8FAFC',
                            color: isEnabled ? '#DC2626' : '#94A3B8',
                            border: isEnabled ? '1px solid #FECACA' : '1px solid #E2E8F0'
                          }}
                        >
                          <i className={`fa-solid ${item.icon}`}></i>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <strong className="text-xs font-extrabold text-slate-900">{item.title}</strong>
                            <span
                              className="px-2 py-0.5 rounded-md text-[9.5px] font-mono font-bold"
                              style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                            >
                              {item.badge}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                            {item.desc}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 shrink-0 self-end sm:self-center flex-wrap">
                        <button
                          type="button"
                          onClick={() => setActiveSimTrigger(item.key)}
                          className="px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold transition flex items-center gap-1 cursor-pointer"
                          style={
                            isPreviewing
                              ? { background: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                              : { background: '#FFFFFF', color: '#B91C1C', border: '1px solid #FECACA' }
                          }
                        >
                          <i className="fa-solid fa-eye text-[9px]"></i>
                          <span>Preview</span>
                        </button>

                        {canEditWhatsApp && (
                          <button
                            type="button"
                            disabled={Boolean(runningTriggerKey)}
                            onClick={() => handleRunTriggerNow(item.key)}
                            className="px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            style={{ background: '#FFFFFF', color: '#0F172A', border: '1px solid #CBD5E1' }}
                            title="Queue WhatsApp alerts for today's matching employees"
                          >
                            <i className={`fa-solid ${isRunning ? 'fa-spinner fa-spin' : 'fa-paper-plane'} text-[9px]`}></i>
                            <span>{isRunning ? 'Queuing...' : 'Send Now'}</span>
                          </button>
                        )}

                        <div className="flex items-center gap-2 pl-2" style={{ borderLeft: '1px solid #FECACA' }}>
                          <label className="relative inline-flex items-center cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              disabled={!canEditWhatsApp}
                              onChange={() => toggleTrigger(item.key)}
                              className="sr-only"
                            />
                            <div
                              className="w-9 h-5 rounded-full transition-colors relative flex items-center px-0.5"
                              style={{ background: isEnabled ? '#DC2626' : '#CBD5E1' }}
                            >
                              <div
                                className="w-4 h-4 rounded-full shadow-xs transition-transform"
                                style={{ background: '#FFFFFF', transform: isEnabled ? 'translateX(16px)' : 'translateX(0)' }}
                              ></div>
                            </div>
                          </label>
                          <span
                            className="text-[9.5px] font-mono font-bold w-11 text-right"
                            style={{ color: isEnabled ? '#DC2626' : '#94A3B8' }}
                          >
                            {isEnabled ? 'ACTIVE' : 'PAUSED'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Trigger Item 5: Custom Dealership Broadcast Composer */}
              <div className="p-4 rounded-2xl space-y-3" style={{ background: '#FEF2F2', border: '1.5px solid #FECACA' }}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="w-8 h-8 rounded-xl flex items-center justify-center text-xs font-bold shrink-0"
                      style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF' }}
                    >
                      <i className="fa-solid fa-bullhorn"></i>
                    </span>
                    <div>
                      <strong className="text-xs font-bold text-slate-900">Admin Custom Dealership Broadcast</strong>
                      <p className="text-[10.5px] text-slate-500">Queue paced WhatsApp announcement to active staff (15–25s interval)</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSimTrigger('broadcast')}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer"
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

                {/* Audience Filter */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={broadcastTargetType}
                    onChange={(e) => setBroadcastTargetType(e.target.value)}
                    className="rounded-xl px-3 py-1.5 text-xs text-slate-800 focus:outline-none"
                    style={{ background: '#FFFFFF', border: '1px solid #FECACA' }}
                  >
                    <option value="all">All Active Staff ({activeStaff.length})</option>
                    <option value="dept">Specific Department</option>
                    <option value="location">Specific Location / Branch</option>
                    <option value="employee">Specific Employee</option>
                  </select>

                  {broadcastTargetType === 'dept' && (
                    <select
                      value={broadcastDept}
                      onChange={(e) => setBroadcastDept(e.target.value)}
                      className="rounded-xl px-3 py-1.5 text-xs text-slate-800 focus:outline-none"
                      style={{ background: '#FFFFFF', border: '1px solid #FECACA' }}
                    >
                      <option value="">-- Choose Department --</option>
                      {departmentOptions.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  )}

                  {broadcastTargetType === 'location' && (
                    <select
                      value={broadcastLoc}
                      onChange={(e) => setBroadcastLoc(e.target.value)}
                      className="rounded-xl px-3 py-1.5 text-xs text-slate-800 focus:outline-none"
                      style={{ background: '#FFFFFF', border: '1px solid #FECACA' }}
                    >
                      <option value="">-- Choose Branch --</option>
                      {locationOptions.map((loc) => {
                        const friendly = friendlyLocName(loc);
                        return (
                          <option key={loc} value={loc}>
                            {friendly !== loc ? `${friendly} (${loc})` : loc}
                          </option>
                        );
                      })}
                    </select>
                  )}

                  {broadcastTargetType === 'employee' && (
                    <select
                      value={broadcastEmpKey}
                      onChange={(e) => setBroadcastEmpKey(e.target.value)}
                      className="rounded-xl px-3 py-1.5 text-xs text-slate-800 focus:outline-none"
                      style={{ background: '#FFFFFF', border: '1px solid #FECACA' }}
                    >
                      <option value="">-- Choose Employee --</option>
                      {activeStaff.map((e) => {
                        const ek = e.empKey || e.emp_key || (e.punc ? `punc_${e.punc}` : e.id);
                        return (
                          <option key={ek} value={ek}>
                            {e.name} {e.phone ? `(${e.phone})` : '(No Phone)'}
                          </option>
                        );
                      })}
                    </select>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={broadcastText}
                    onChange={(e) => setBroadcastText(e.target.value)}
                    placeholder="Type dealership announcement (e.g. Workshop inventory audit tomorrow at 08:30 AM)..."
                    className="flex-1 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none"
                    style={{ background: '#FFFFFF', border: '1px solid #FECACA' }}
                  />
                  <button
                    type="button"
                    disabled={isBroadcasting || !canEditWhatsApp}
                    onClick={handleBroadcast}
                    className="px-4 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                    style={{
                      background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                      color: '#FFFFFF',
                      border: '1px solid #B91C1C',
                      boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                    }}
                  >
                    <i className={`fa-solid ${isBroadcasting ? 'fa-spinner fa-spin' : 'fa-paper-plane'} text-xs`}></i>
                    <span>{isBroadcasting ? 'Queuing...' : 'Broadcast Now'}</span>
                  </button>
                </div>
              </div>

            </div>

            {/* Card 3: Recent Dispatch Audit Trail Table */}
            <div
              className="p-5 md:p-6 rounded-3xl space-y-3"
              style={{
                background: '#FFFFFF',
                border: '1.5px solid #FECACA',
                borderTop: '4px solid #DC2626',
                boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
              }}
            >
              <div className="flex items-center justify-between pb-2 gap-2 flex-wrap" style={{ borderBottom: '1px solid #FEE2E2' }}>
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-clock-rotate-left text-xs" style={{ color: '#DC2626' }}></i>
                  <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                    Live WhatsApp Dispatch Log
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => loadStatus(true)}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition cursor-pointer"
                    style={{ background: '#F8FAFC', color: '#334155', border: '1px solid #E2E8F0' }}
                  >
                    Refresh
                  </button>
                  {canEditWhatsApp && (
                    <button
                      type="button"
                      onClick={handleClearLog}
                      className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition cursor-pointer"
                      style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                    >
                      Clear Log
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[10px] font-mono text-slate-400 uppercase">
                      <th className="py-2 pr-3">Ref ID</th>
                      <th className="py-2 pr-3">Timestamp</th>
                      <th className="py-2 pr-3">Recipient</th>
                      <th className="py-2 pr-3">Trigger Type</th>
                      <th className="py-2 pr-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                    {!logs.length ? (
                      <tr>
                        <td colSpan="5" className="py-6 text-center text-xs text-slate-400">
                          No WhatsApp alerts dispatched yet.
                        </td>
                      </tr>
                    ) : (
                      logs.map((l, idx) => (
                        <tr key={l.id || idx} className="hover:bg-slate-50/80 transition">
                          <td className="py-2.5 pr-3 text-slate-500 font-bold">{l.id || l.refId}</td>
                          <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap">{formatDispatchTimestamp(l.timestamp)}</td>
                          <td className="py-2.5 pr-3 font-sans font-semibold text-slate-800">{l.recipient}</td>
                          <td className="py-2.5 pr-3 font-sans text-slate-600">{l.type}</td>
                          <td className="py-2.5 pr-3" title={l.errorText || ''}>
                            {l.status === 'Failed' ? (
                              <span className="text-red-600 font-bold flex items-center gap-1">
                                <i className="fa-solid fa-triangle-exclamation text-[9px]"></i> Failed
                              </span>
                            ) : l.status === 'Queued' ? (
                              <span className="text-amber-600 font-bold flex items-center gap-1">
                                <i className="fa-solid fa-hourglass-half text-[9px]"></i> Queued
                              </span>
                            ) : (
                              <span className="text-emerald-600 font-bold flex items-center gap-1">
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

          {/* RIGHT COLUMN (5 Cols): Interactive Smartphone Simulator */}
          <div className="lg:col-span-5 sticky top-24 space-y-4">

            <div
              className="rounded-3xl overflow-hidden flex flex-col"
              style={{
                background: '#FFFFFF',
                border: '2px solid #FECACA',
                boxShadow: '0 14px 34px rgba(220, 38, 38, 0.10)'
              }}
            >

              {/* Smartphone Status Bar */}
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

              {/* WhatsApp App Header */}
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
                    YH
                  </div>
                  <div className="leading-tight">
                    <div className="text-xs font-bold flex items-center gap-1 text-white">
                      <span>Yash Honda Alerts</span>
                      <i className="fa-solid fa-circle-check text-[10px]" style={{ color: '#FECACA' }}></i>
                    </div>
                    <span className="text-[9.5px] font-mono" style={{ color: '#FEE2E2' }}>
                      {bridgeStatus.connected && bridgeStatus.phone ? `+${bridgeStatus.phone}` : 'Render WhatsApp Bridge'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 text-xs" style={{ color: '#FEE2E2' }}>
                  <i className="fa-solid fa-phone"></i>
                  <i className="fa-solid fa-ellipsis-vertical"></i>
                </div>
              </div>

              {/* Smartphone Chat Viewport */}
              <div
                className="p-4 min-h-[360px] flex flex-col justify-start space-y-3 relative overflow-hidden"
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
                  <p className="text-xs leading-relaxed font-sans text-slate-800">
                    {simContent.body}
                  </p>
                  <div className="pt-1 text-[9px] font-mono text-slate-400 flex items-center justify-between" style={{ borderTop: '1px solid #FEE2E2' }}>
                    <span>{simContent.footer}</span>
                    <div className="flex items-center gap-1 text-slate-400">
                      <span>{simContent.time}</span>
                      <i className="fa-solid fa-check-double text-[10px]" style={{ color: '#DC2626' }}></i>
                    </div>
                  </div>
                  <div className="pt-1.5 space-y-1.5">
                    <div
                      className="w-full py-1.5 rounded-lg text-[10.5px] font-bold text-center"
                      style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                    >
                      <i className="fa-solid fa-arrow-up-right-from-square text-[9px] mr-1"></i>
                      <span>{simContent.btn1}</span>
                    </div>
                    <div
                      className="w-full py-1.5 rounded-lg text-[10px] font-semibold text-center"
                      style={{ background: '#FFFFFF', color: '#475569', border: '1px solid #E2E8F0' }}
                    >
                      <span>{simContent.btn2}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Test Dispatcher Toolbar */}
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
                      border: '1px solid #B91C1C',
                      boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                    }}
                  >
                    {isSendingTest ? (
                      <>
                        <i className="fa-solid fa-spinner fa-spin text-[10px]"></i>
                        <span>Sending...</span>
                      </>
                    ) : (
                      <>
                        <i className="fa-solid fa-paper-plane text-[10px]"></i>
                        <span>Send Test</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

            </div>

          </div>

        </div>

      </div>

      {/* Live QR Code Pairing Modal */}
      {qrModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)' }}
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
      )}
    </div>
  );
}
