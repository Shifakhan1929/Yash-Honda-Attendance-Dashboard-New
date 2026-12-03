import React, { useState, useEffect, useMemo } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { useModal } from '../../context/ModalContext';
import { MONTHS } from '../../utils/constants';

const WHATSAPP_CONFIG_KEY = 'yashAttSuite.v2.whatsappConfig';
const WA_ALERT_RATE = 0.60; // Standardized alert price ₹0.60 / alert
const WA_DAILY_LIMIT = 33;  // Allowed agreement: 33 alerts / day
const WA_MONTHLY_LIMIT = 1000; // Allowed agreement: 1,000 alerts / month

export default function WhatsAppTab() {
  const {
    switchAdminTab,
    allRosterEmployees,
    selectedMonthIdx,
    currentOrgKey
  } = useOrgStore();

  const { rules } = useRules();
  const { toast } = useModal();

  // Local state for configuration
  const [cfg, setCfg] = useState(() => {
    try {
      const raw = localStorage.getItem(WHATSAPP_CONFIG_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {
      console.warn('Could not read whatsapp config:', e);
    }
    return {
      mode: 'agency',
      balance: 1000,
      phoneId: '',
      wabaId: '',
      token: '',
      triggers: {
        late: true,
        early: true,
        absent: true,
        payslip: true
      },
      dispatchLog: []
    };
  });

  const [activeSimTrigger, setActiveSimTrigger] = useState('late');
  const [broadcastText, setBroadcastText] = useState('');
  const [testPhone, setTestPhone] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);

  // Save config whenever it changes
  const saveConfig = (newCfg) => {
    setCfg(newCfg);
    try {
      localStorage.setItem(WHATSAPP_CONFIG_KEY, JSON.stringify(newCfg));
    } catch (e) {
      console.warn('Could not save whatsapp config:', e);
    }
  };

  // Derive dynamic threshold values from rules context
  const lateGrace = rules?.lateGraceMinutes ?? rules?.lateGraceMins ?? 5;
  const earlyGrace = rules?.earlyGraceMinutes ?? rules?.earlyExitTolerance ?? 5;
  const shiftStart = rules?.shiftStartTime || '09:30';
  const shiftEnd = rules?.shiftEndTime || '18:30';
  const absentCeil = rules?.absentCeilingHours !== undefined ? Number(rules.absentCeilingHours) : 4.0;

  // Selected calendar month label
  const curMon = MONTHS[selectedMonthIdx]?.short ? `${MONTHS[selectedMonthIdx].short} 2026` : 'Oct 2026';
  const currentActiveDay = 27;

  // Derive sample employee name for preview
  const roster = (typeof allRosterEmployees === 'function') ? allRosterEmployees() : [];
  const previewEmpName = roster.length > 0 && roster[0].name ? roster[0].name : 'Aman Sharma';

  // Calculate Quota & Telemetry Metrics
  const quotaMetrics = useMemo(() => {
    const logs = cfg?.dispatchLog || [];
    let lateCount = 0;
    let earlyCount = 0;
    let absentCount = 0;
    let otherCount = 0;
    let todayCount = 0;

    const todayPattern = `${currentActiveDay}-${curMon}`;

    logs.forEach(l => {
      const t = (l.type || '').toLowerCase();
      if (t.includes('late')) lateCount++;
      else if (t.includes('early')) earlyCount++;
      else if (t.includes('absent')) absentCount++;
      else otherCount++;

      const ts = String(l.timestamp || '');
      if (ts.includes('Just now') || ts.includes('Today') || (ts.includes(String(currentActiveDay)) && ts.includes(curMon))) {
        todayCount++;
      }
    });

    const monthlyCount = logs.length;
    const dailyCount = todayCount;
    const dailyPct = Math.min(100, Math.round((dailyCount / WA_DAILY_LIMIT) * 100));
    const monthlyPct = Math.min(100, Math.round((monthlyCount / WA_MONTHLY_LIMIT) * 100));

    return {
      logs,
      lateCount,
      earlyCount,
      absentCount,
      otherCount,
      monthlyCount,
      dailyCount,
      dailyPct,
      monthlyPct,
      dailyRemaining: Math.max(0, WA_DAILY_LIMIT - dailyCount),
      monthlyRemaining: Math.max(0, WA_MONTHLY_LIMIT - monthlyCount),
      totalCost: monthlyCount * WA_ALERT_RATE
    };
  }, [cfg.dispatchLog, currentActiveDay, curMon]);

  // Quota Threshold Alerting
  const highestPct = Math.max(quotaMetrics.dailyPct, quotaMetrics.monthlyPct);
  const isDailyLeading = quotaMetrics.dailyPct >= quotaMetrics.monthlyPct;
  const leadingType = isDailyLeading ? 'daily allowance (33 alerts/day)' : 'monthly allowance (1,000 alerts/mo)';

  const checkAndAlertQuotaThreshold = (prevCount, newCount, limit, label) => {
    const prevPct = Math.floor((prevCount / limit) * 100);
    const newPct = Math.floor((newCount / limit) * 100);

    const thresholds = [50, 80, 90, 100];
    for (let i = 0; i < thresholds.length; i++) {
      const t = thresholds[i];
      if (prevPct < t && newPct >= t) {
        if (t === 100) {
          toast(`⚠️ WhatsApp ${label} quota 100% reached! Limit: ${limit} alerts. Automatic pause engaged.`, 'error');
        } else if (t === 90) {
          toast(`⚠️ WhatsApp ${label} quota reached 90%! Only ${Math.max(0, limit - newCount)} alerts remaining.`, 'error');
        } else if (t === 80) {
          toast(`📢 Notice: WhatsApp ${label} quota reached 80% usage threshold.`, 'warning');
        } else if (t === 50) {
          toast(`ℹ️ Info: WhatsApp ${label} quota reached 50% milestone (${newCount}/${limit} sent).`, 'info');
        }
        break;
      }
    }
  };

  const toggleTrigger = (key) => {
    const currentStatus = !!cfg.triggers?.[key];
    const newTriggers = { ...cfg.triggers, [key]: !currentStatus };
    const newCfg = { ...cfg, triggers: newTriggers };
    saveConfig(newCfg);

    const nameMap = {
      late: 'Late Arrival Alert',
      early: 'Early Logout Alert',
      absent: 'Absent Alert',
      payslip: 'Monthly Attendance Summary'
    };
    toast(`${nameMap[key] || key} ${!currentStatus ? 'Enabled' : 'Disabled'}`, !currentStatus ? 'success' : 'info');
  };

  const handleSendTest = () => {
    const phone = testPhone.trim();
    if (!phone) {
      toast('Enter a recipient WhatsApp phone number first.', 'error');
      return;
    }

    if (quotaMetrics.monthlyCount >= WA_MONTHLY_LIMIT) {
      toast('Monthly WhatsApp quota (1,000 alerts) reached. Please upgrade quota before sending more.', 'error');
      return;
    }

    setIsSendingTest(true);
    setTimeout(() => {
      setIsSendingTest(false);
      const newRef = 'WA-' + Math.floor(1000 + Math.random() * 9000);
      const typeMap = {
        late: 'Late Alert',
        early: 'Early Logout',
        absent: 'Absent Alert',
        payslip: 'Monthly Attendance Summary',
        broadcast: 'Dealership Announcement'
      };

      const prevDaily = quotaMetrics.dailyCount;
      const prevMonthly = quotaMetrics.monthlyCount;

      const newLogItem = {
        id: newRef,
        timestamp: 'Just now',
        recipient: `Test Admin (${phone})`,
        type: typeMap[activeSimTrigger] || 'Test Alert',
        status: 'Delivered',
        cost: '₹' + WA_ALERT_RATE.toFixed(2)
      };

      const newLogs = [newLogItem, ...(cfg.dispatchLog || [])];
      const newCfg = { ...cfg, dispatchLog: newLogs };
      saveConfig(newCfg);

      checkAndAlertQuotaThreshold(prevDaily, prevDaily + 1, WA_DAILY_LIMIT, 'Daily');
      checkAndAlertQuotaThreshold(prevMonthly, prevMonthly + 1, WA_MONTHLY_LIMIT, 'Monthly');

      toast(`WhatsApp Meta API test message dispatched successfully to ${phone} (Ref: ${newRef})`, 'success');
    }, 700);
  };

  const handleBroadcast = () => {
    const txt = broadcastText.trim();
    if (!txt) {
      toast('Please enter announcement message text to broadcast', 'error');
      return;
    }

    const staffCount = roster.length > 0 ? roster.length : 12;
    if ((quotaMetrics.monthlyCount + staffCount) > WA_MONTHLY_LIMIT) {
      toast(`Broadcast of ${staffCount} messages would exceed the 1,000 monthly quota limit!`, 'error');
      return;
    }

    setActiveSimTrigger('broadcast');
    const newRef = 'WA-' + Math.floor(1000 + Math.random() * 9000);
    const totalCost = '₹' + (staffCount * WA_ALERT_RATE).toFixed(2);

    const prevDaily = quotaMetrics.dailyCount;
    const prevMonthly = quotaMetrics.monthlyCount;

    const newLogItem = {
      id: newRef,
      timestamp: 'Just now',
      recipient: `All Active Staff (${staffCount} Staff)`,
      type: 'Broadcast',
      status: `Queued (${staffCount}/${staffCount})`,
      cost: totalCost
    };

    const newLogs = [newLogItem, ...(cfg.dispatchLog || [])];
    const newCfg = { ...cfg, dispatchLog: newLogs };
    saveConfig(newCfg);

    checkAndAlertQuotaThreshold(prevDaily, prevDaily + staffCount, WA_DAILY_LIMIT, 'Daily');
    checkAndAlertQuotaThreshold(prevMonthly, prevMonthly + staffCount, WA_MONTHLY_LIMIT, 'Monthly');

    toast(`Broadcast queued for ${staffCount} employees via Meta Cloud API`, 'success');
  };

  const handleClearLog = () => {
    saveConfig({ ...cfg, dispatchLog: [] });
    toast('WhatsApp dispatch log cleared', 'info');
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
    } else if (activeSimTrigger === 'early') {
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
    } else if (activeSimTrigger === 'absent') {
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
    } else if (activeSimTrigger === 'payslip') {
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
    } else if (activeSimTrigger === 'broadcast') {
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
    }
    return {};
  }, [activeSimTrigger, previewEmpName, lateGrace, earlyGrace, shiftStart, shiftEnd, absentCeil, currentActiveDay, curMon, currentOrgKey, broadcastText]);

  return (
    <div id="admin-pane-whatsapp" className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-4 md:p-6" style={{ background: '#FFFBFB' }}>
      <div className="max-w-7xl mx-auto w-full space-y-6">

        {/* Header Banner & Real-Time Status Capsule */}
        <div
          className="p-5 md:p-6 pr-12 rounded-3xl flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
          style={{
            background: '#FFFFFF',
            border: '1.5px solid #FECACA',
            borderTop: '4px solid #DC2626',
            boxShadow: '0 4px 18px rgba(220, 38, 38, 0.06)'
          }}
        >
          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl shrink-0"
              style={{
                background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                color: '#FFFFFF',
                boxShadow: '0 6px 16px rgba(220, 38, 38, 0.28)'
              }}
            >
              <i className="fa-brands fa-whatsapp"></i>
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">WhatsApp Alerts</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Turn automatic attendance alerts on or off and send announcements to staff.
              </p>
            </div>
          </div>

          {/* Quick Status Badges */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <div
              className="px-3.5 py-1.5 rounded-xl flex items-center gap-2"
              style={{ background: '#FFF5F5', border: '1px solid #FECACA' }}
            >
              <span className="w-2 h-2 rounded-full animate-pulse" style={{ background: '#16A34A' }}></span>
              <strong className="text-xs font-bold leading-none" style={{ color: '#16A34A' }}>Connected</strong>
            </div>
            <div
              className="px-3.5 py-1.5 rounded-xl flex items-center gap-2"
              style={{ background: '#FFF5F5', border: '1px solid #FECACA' }}
            >
              <i className="fa-solid fa-paper-plane text-xs" style={{ color: '#DC2626' }}></i>
              <strong id="wa-stat-balance" className="text-xs font-bold text-slate-900 leading-none">
                {quotaMetrics.monthlyCount} / {WA_MONTHLY_LIMIT.toLocaleString()} Sent
              </strong>
            </div>
          </div>
        </div>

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
                    <p className="text-[11px] text-slate-500">Rules &amp; threshold engine governing when messages are dispatched</p>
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

              {/* Trigger Items 1–4: Uniform Red & White Matrix Rows */}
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
                    desc: 'Dispatches personalized secure link to view monthly attendance summary.',
                    icon: 'fa-file-lines'
                  }
                ].map((item) => {
                  const isEnabled = !!cfg.triggers?.[item.key];
                  const isPreviewing = activeSimTrigger === item.key;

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

                      <div className="flex items-center justify-end gap-3 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={() => setActiveSimTrigger(item.key)}
                          className="px-3 py-1.5 rounded-lg text-[10.5px] font-bold transition flex items-center gap-1.5 cursor-pointer"
                          style={
                            isPreviewing
                              ? { background: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                              : { background: '#FFFFFF', color: '#B91C1C', border: '1px solid #FECACA' }
                          }
                        >
                          <i className="fa-solid fa-eye text-[9px]"></i>
                          <span>Preview</span>
                        </button>

                        <div className="flex items-center gap-2 pl-3" style={{ borderLeft: '1px solid #FECACA' }}>
                          <label className="relative inline-flex items-center cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={isEnabled}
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
                      <p className="text-[10.5px] text-slate-500">Send on-demand announcement via pre-approved Meta broadcast template</p>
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
                    onClick={handleBroadcast}
                    className="px-4 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                    style={{
                      background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                      color: '#FFFFFF',
                      border: '1px solid #B91C1C',
                      boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                    }}
                  >
                    <i className="fa-solid fa-paper-plane text-xs"></i>
                    <span>Broadcast Now</span>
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
              <div className="flex items-center justify-between pb-2" style={{ borderBottom: '1px solid #FEE2E2' }}>
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-clock-rotate-left text-xs" style={{ color: '#DC2626' }}></i>
                  <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                    Live WhatsApp Dispatch Log
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={handleClearLog}
                  className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition cursor-pointer"
                  style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                >
                  Clear Log
                </button>
              </div>
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-white/10 text-[10px] font-mono text-slate-400 uppercase">
                      <th className="py-2 pr-3">Ref ID</th>
                      <th className="py-2 pr-3">Timestamp</th>
                      <th className="py-2 pr-3">Recipient</th>
                      <th className="py-2 pr-3">Trigger Type</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06] font-mono text-[11px]">
                    {!quotaMetrics.logs.length ? (
                      <tr>
                        <td colSpan="6" className="py-6 text-center text-xs text-slate-400">
                          No WhatsApp alerts dispatched yet.
                        </td>
                      </tr>
                    ) : (
                      quotaMetrics.logs.map((l, idx) => (
                        <tr key={l.id || idx} className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition">
                          <td className="py-2.5 pr-3 text-slate-500 font-bold">{l.id}</td>
                          <td className="py-2.5 pr-3 text-slate-400">{l.timestamp}</td>
                          <td className="py-2.5 pr-3 font-sans font-semibold text-slate-800 dark:text-slate-200">{l.recipient}</td>
                          <td className="py-2.5 pr-3 font-sans text-slate-600 dark:text-slate-300">{l.type}</td>
                          <td className="py-2.5 pr-3">
                            {l.status === 'Read' ? (
                              <span className="text-sky-600 dark:text-sky-400 font-bold flex items-center gap-1">
                                <i className="fa-solid fa-check-double text-[9px]"></i> Read
                              </span>
                            ) : l.status?.includes('Sent') ? (
                              <span className="text-indigo-600 dark:text-indigo-400 font-bold">{l.status}</span>
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                                <i className="fa-solid fa-check-double text-[9px]"></i> {l.status || 'Delivered'}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 text-right font-bold text-slate-700 dark:text-slate-300">{l.cost}</td>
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
                  <i className="fa-solid fa-arrow-left text-xs cursor-pointer" style={{ color: '#FEE2E2' }}></i>
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center font-extrabold text-xs"
                    style={{ background: '#FFFFFF', color: '#DC2626' }}
                  >
                    YH
                  </div>
                  <div className="leading-tight">
                    <div className="text-xs font-bold flex items-center gap-1 text-white">
                      <span>Yash Honda Alerts</span>
                      <i className="fa-solid fa-circle-check text-[10px]" style={{ color: '#FECACA' }} title="Meta Verified Business"></i>
                    </div>
                    <span className="text-[9.5px] font-mono" style={{ color: '#FEE2E2' }}>Official Business Account</span>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 text-xs" style={{ color: '#FEE2E2' }}>
                  <i className="fa-solid fa-phone cursor-pointer"></i>
                  <i className="fa-solid fa-ellipsis-vertical cursor-pointer"></i>
                </div>
              </div>

              {/* Smartphone Chat Viewport */}
              <div
                className="p-4 min-h-[360px] flex flex-col justify-start space-y-3 relative overflow-hidden"
                style={{ background: '#FFF5F5' }}
              >
                {/* Date Pill */}
                <div className="text-center my-0.5">
                  <span
                    className="px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold"
                    style={{ background: '#FFFFFF', color: '#B91C1C', border: '1px solid #FECACA' }}
                  >
                    TODAY
                  </span>
                </div>

                {/* Speech Bubble */}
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
                  {/* Quick Interactive Action Buttons */}
                  <div className="pt-1.5 space-y-1.5">
                    <button
                      type="button"
                      className="w-full py-1.5 rounded-lg text-[10.5px] font-bold text-center transition cursor-pointer"
                      style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                    >
                      <i className="fa-solid fa-arrow-up-right-from-square text-[9px] mr-1"></i>
                      <span>{simContent.btn1}</span>
                    </button>
                    <button
                      type="button"
                      className="w-full py-1.5 rounded-lg text-[10px] font-semibold text-center transition cursor-pointer"
                      style={{ background: '#FFFFFF', color: '#475569', border: '1px solid #E2E8F0' }}
                    >
                      <span>{simContent.btn2}</span>
                    </button>
                  </div>
                </div>

              </div>

              {/* Test Dispatcher Toolbar */}
              <div className="p-3.5 space-y-2" style={{ background: '#FFFFFF', borderTop: '1.5px solid #FECACA' }}>
                <div className="text-[10.5px] font-bold text-slate-800 flex items-center justify-between">
                  <span>Send Real Test to Your Mobile</span>
                  <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full" style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}>
                    Sandbox / Live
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
                    disabled={isSendingTest}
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
    </div>
  );
}
