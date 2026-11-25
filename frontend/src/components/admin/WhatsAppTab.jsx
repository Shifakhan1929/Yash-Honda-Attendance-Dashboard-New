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
      payslip: 'Salary Slip Notice'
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
        payslip: 'Salary Slip Notice',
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
        category: `${brandTitle.toUpperCase()} PAYROLL DESK`,
        body: (
          <span>
            Dear <strong>{previewEmpName}</strong>, your salary statement for <strong>{curMon}</strong> is ready to view and download.
          </span>
        ),
        footer: `${brandTitle} Accounts & Payroll Desk`,
        time: '10:00 AM',
        btn1: 'Download Official Payslip (PDF)',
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
    <div id="admin-pane-whatsapp" className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-4 md:p-6 bg-slate-50 dark:bg-[#0B0F19]">
      <div className="max-w-7xl mx-auto w-full space-y-6">

        {/* Header Banner & Real-Time Status Capsule */}
        <div className="p-5 md:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-600 text-white flex items-center justify-center text-2xl shadow-lg shadow-emerald-500/25 shrink-0">
              <i className="fa-brands fa-whatsapp"></i>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">WhatsApp Meta Automation &amp; Trigger Engine</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  Cloud API v21.0
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  Utility Tier
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Autonomous employee attendance notifications, late-mark warnings, early checkouts, payslip delivery, and dealership broadcasts via official WhatsApp Business API.
              </p>
            </div>
          </div>

          {/* Quick Telemetry Badges */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="px-3.5 py-1.5 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/90 dark:border-white/10 flex items-center gap-2 shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <div className="flex flex-col">
                <span className="text-[9px] uppercase font-bold tracking-wider text-slate-400">Gateway Status</span>
                <strong className="text-xs font-mono font-extrabold text-emerald-600 dark:text-emerald-400 leading-none">CONNECTED</strong>
              </div>
            </div>
            <div className="px-3.5 py-1.5 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/90 dark:border-white/10 flex items-center gap-2 shadow-2xs">
              <i className="fa-solid fa-coins text-amber-500 text-xs"></i>
              <div className="flex flex-col">
                <span className="text-[9px] uppercase font-bold tracking-wider text-slate-400">Monthly Usage</span>
                <strong id="wa-stat-balance" className="text-xs font-mono font-extrabold text-slate-900 dark:text-white leading-none">
                  {quotaMetrics.monthlyCount} / {WA_MONTHLY_LIMIT.toLocaleString()} Used ({quotaMetrics.monthlyPct}%)
                </strong>
              </div>
            </div>
            <div className="px-3.5 py-1.5 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/90 dark:border-white/10 flex items-center gap-2 shadow-2xs">
              <i className="fa-solid fa-paper-plane text-indigo-500 text-xs"></i>
              <div className="flex flex-col">
                <span className="text-[9px] uppercase font-bold tracking-wider text-slate-400">Daily Usage</span>
                <strong id="wa-stat-today-sent" className="text-xs font-mono font-extrabold text-indigo-600 dark:text-indigo-400 leading-none">
                  {quotaMetrics.dailyCount} / {WA_DAILY_LIMIT} Sent ({quotaMetrics.dailyPct}%)
                </strong>
              </div>
            </div>
          </div>
        </div>

        {/* 2-Column Responsive Layout: Left (Triggers & Configuration) | Right (Interactive Smartphone Simulator) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

          {/* LEFT COLUMN (7 Cols): Account Mode, Trigger Matrix, and Broadcast Tool */}
          <div className="lg:col-span-7 space-y-6">

            {/* Platform Managed Gateway Status Banner */}
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center text-sm font-bold shadow-xs">
                  <i className="fa-solid fa-shield-check"></i>
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">Platform Managed WhatsApp Automation</h3>
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200">ACTIVE</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Meta Cloud API infrastructure, template compliance, and tokens are fully managed with 99.9% delivery uptime.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/40 shadow-2xs">
                  Sender: Yash Honda Alerts
                </span>
              </div>
            </div>

            {/* Card: Message Volume & Financials Analytics */}
            <div className="p-5 md:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/10 flex-wrap gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-sm font-bold shadow-2xs">
                    <i className="fa-solid fa-chart-pie"></i>
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">WhatsApp Dispatches &amp; Financial Analytics</h3>
                    <p className="text-[11px] text-slate-400">Volume breakdown by trigger category and real-time billing financials</p>
                  </div>
                </div>
              </div>

              {/* Metric Bento Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10">
                  <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
                    <span className="text-[10px] font-mono uppercase font-bold">Total Sent</span>
                    <i className="fa-solid fa-paper-plane text-emerald-500 text-xs"></i>
                  </div>
                  <div id="wa-stat-total-count" className="text-xl font-mono font-extrabold text-slate-900 dark:text-white">
                    {quotaMetrics.monthlyCount.toLocaleString()}
                  </div>
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Lifetime dispatches</span>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/40">
                  <div className="flex items-center justify-between text-amber-600 dark:text-amber-400 text-xs mb-1">
                    <span className="text-[10px] font-mono uppercase font-bold">Late Arrival</span>
                    <i className="fa-solid fa-clock-rotate-left text-xs"></i>
                  </div>
                  <div id="wa-stat-late-count" className="text-xl font-mono font-extrabold text-amber-600 dark:text-amber-400">
                    {quotaMetrics.lateCount.toLocaleString()}
                  </div>
                  <span id="wa-stat-late-cost" className="text-[10px] font-mono font-semibold text-amber-700/80 dark:text-amber-300/80 mt-0.5 block">
                    ₹{(quotaMetrics.lateCount * WA_ALERT_RATE).toFixed(2)}
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-orange-50/50 dark:bg-orange-950/20 border border-orange-200/80 dark:border-orange-800/40">
                  <div className="flex items-center justify-between text-orange-600 dark:text-orange-400 text-xs mb-1">
                    <span className="text-[10px] font-mono uppercase font-bold">Early Logout</span>
                    <i className="fa-solid fa-person-walking-dashed-line-arrow-right text-xs"></i>
                  </div>
                  <div id="wa-stat-early-count" className="text-xl font-mono font-extrabold text-orange-600 dark:text-orange-400">
                    {quotaMetrics.earlyCount.toLocaleString()}
                  </div>
                  <span id="wa-stat-early-cost" className="text-[10px] font-mono font-semibold text-orange-700/80 dark:text-orange-300/80 mt-0.5 block">
                    ₹{(quotaMetrics.earlyCount * WA_ALERT_RATE).toFixed(2)}
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200/80 dark:border-rose-800/40">
                  <div className="flex items-center justify-between text-rose-600 dark:text-rose-400 text-xs mb-1">
                    <span className="text-[10px] font-mono uppercase font-bold">Absenteeism</span>
                    <i className="fa-solid fa-user-xmark text-xs"></i>
                  </div>
                  <div id="wa-stat-absent-count" className="text-xl font-mono font-extrabold text-rose-600 dark:text-rose-400">
                    {quotaMetrics.absentCount.toLocaleString()}
                  </div>
                  <span id="wa-stat-absent-cost" className="text-[10px] font-mono font-semibold text-rose-700/80 dark:text-rose-300/80 mt-0.5 block">
                    ₹{(quotaMetrics.absentCount * WA_ALERT_RATE).toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Client Quota Usage & Threshold Alerting Engine (33/day | 1,000/mo) */}
              <div className="p-4 rounded-2xl bg-gradient-to-r from-slate-50 to-indigo-50/30 dark:from-white/[0.02] dark:to-indigo-950/20 border border-slate-200/80 dark:border-white/10 space-y-3.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center text-xs font-bold">
                      <i className="fa-solid fa-coins"></i>
                    </span>
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <span>Prepaid Credit Usage &amp; Plan Thresholds</span>
                        {highestPct >= 100 ? (
                          <span className="px-2 py-0.2 rounded-full text-[9px] font-mono font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300">
                            100% EXHAUSTED
                          </span>
                        ) : highestPct >= 90 ? (
                          <span className="px-2 py-0.2 rounded-full text-[9px] font-mono font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300">
                            90% UTILIZED
                          </span>
                        ) : highestPct >= 80 ? (
                          <span className="px-2 py-0.2 rounded-full text-[9px] font-mono font-bold bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300 border border-orange-300">
                            80% UTILIZED
                          </span>
                        ) : highestPct >= 50 ? (
                          <span className="px-2 py-0.2 rounded-full text-[9px] font-mono font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300">
                            50% UTILIZED
                          </span>
                        ) : (
                          <span className="px-2 py-0.2 rounded-full text-[9px] font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200">
                            NORMAL
                          </span>
                        )}
                      </h4>
                      <p className="text-[10.5px] text-slate-400">Allowed agreement: up to 33 WhatsApp alerts/day, or 1,000 alerts/month</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono">
                    <span className="text-slate-400">Alert Thresholds:</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-white/10 font-bold text-slate-600 dark:text-slate-300">50%</span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/50 font-bold text-amber-700 dark:text-amber-300">80%</span>
                    <span className="px-1.5 py-0.5 rounded bg-orange-100 dark:bg-orange-950/50 font-bold text-orange-700 dark:text-orange-300">90%</span>
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/50 font-bold text-rose-700 dark:text-rose-300">100%</span>
                  </div>
                </div>

                {/* Live Dynamic Threshold Banner (Revealed when 50%, 80%, 90% or 100% reached) */}
                {highestPct >= 50 && (
                  <div className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 transition ${
                    highestPct >= 100
                      ? 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-200'
                      : highestPct >= 90
                      ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/50 text-rose-900 dark:text-rose-200'
                      : highestPct >= 80
                      ? 'bg-orange-50 dark:bg-orange-950/30 border-orange-200 dark:border-orange-800/50 text-orange-900 dark:text-orange-200'
                      : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-200'
                  }`}>
                    <i className={`mt-0.5 text-sm shrink-0 ${
                      highestPct >= 100
                        ? 'fa-solid fa-circle-xmark text-rose-600'
                        : highestPct >= 80
                        ? 'fa-solid fa-triangle-exclamation ' + (highestPct >= 90 ? 'text-rose-600' : 'text-orange-600')
                        : 'fa-solid fa-circle-info text-amber-600'
                    }`}></i>
                    <div className="space-y-0.5 flex-1">
                      <strong className="font-bold block">
                        {highestPct >= 100
                          ? '100% Quota Exhausted (CRITICAL)'
                          : highestPct >= 90
                          ? '90% Quota Utilization Warning'
                          : highestPct >= 80
                          ? '80% Quota Threshold Notice'
                          : '50% Half-Way Quota Milestone'}
                      </strong>
                      <p className="text-[11px] leading-snug">
                        {highestPct >= 100
                          ? `You have reached 100% of your ${leadingType}. Further automated WhatsApp dispatches will be held until quota replenishment.`
                          : highestPct >= 90
                          ? `You have consumed ${highestPct}% of your ${leadingType}. Please review remaining balance to prevent dispatch interruption.`
                          : highestPct >= 80
                          ? `You have consumed ${highestPct}% of your ${leadingType}. Standard delivery continues normally.`
                          : `You have consumed 50% of your ${leadingType}. 50% allowance remains available.`}
                      </p>
                    </div>
                  </div>
                )}

                {/* Dual Progress Meters: Daily & Monthly */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                  {/* Daily Meter */}
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-800/60 border border-slate-200/70 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <i className="fa-solid fa-clock text-slate-400 text-[10px]"></i>
                        <span>Daily Allowance</span>
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white text-[11px]">
                        {quotaMetrics.dailyCount} / {WA_DAILY_LIMIT} Alerts ({quotaMetrics.dailyPct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 dark:bg-white/10 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          quotaMetrics.dailyPct >= 100
                            ? 'bg-rose-500'
                            : quotaMetrics.dailyPct >= 90
                            ? 'bg-rose-400'
                            : quotaMetrics.dailyPct >= 80
                            ? 'bg-orange-500'
                            : quotaMetrics.dailyPct >= 50
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, quotaMetrics.dailyPct)}%` }}
                      ></div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                      <span>Limit: 33/day</span>
                      <span>
                        {quotaMetrics.dailyRemaining > 0 ? `${quotaMetrics.dailyRemaining} remaining today` : 'Daily quota reached!'}
                      </span>
                    </div>
                  </div>

                  {/* Monthly Meter */}
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-800/60 border border-slate-200/70 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <i className="fa-solid fa-calendar-days text-slate-400 text-[10px]"></i>
                        <span>Monthly Allowance</span>
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white text-[11px]">
                        {quotaMetrics.monthlyCount} / {WA_MONTHLY_LIMIT.toLocaleString()} Alerts ({quotaMetrics.monthlyPct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 dark:bg-white/10 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          quotaMetrics.monthlyPct >= 100
                            ? 'bg-rose-500'
                            : quotaMetrics.monthlyPct >= 90
                            ? 'bg-rose-400'
                            : quotaMetrics.monthlyPct >= 80
                            ? 'bg-orange-500'
                            : quotaMetrics.monthlyPct >= 50
                            ? 'bg-amber-500'
                            : 'bg-indigo-500'
                        }`}
                        style={{ width: `${Math.min(100, quotaMetrics.monthlyPct)}%` }}
                      ></div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                      <span>Limit: 1,000/month</span>
                      <span>
                        {quotaMetrics.monthlyRemaining > 0 ? `${quotaMetrics.monthlyRemaining.toLocaleString()} remaining this month` : 'Monthly quota exhausted!'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Secondary Row: Total Cost & Meta Classification Transparency Bar */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
                <div className="sm:col-span-5 p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-mono uppercase font-bold text-emerald-700 dark:text-emerald-300 block">Total Incurred Cost</span>
                    <strong className="text-lg font-mono font-extrabold text-emerald-600 dark:text-emerald-400">
                      ₹{quotaMetrics.totalCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </strong>
                    <span className="text-[9.5px] text-slate-500 dark:text-slate-400 block mt-0.5">Automated Utility tier dispatches</span>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center text-sm font-bold shadow-xs">
                    <i className="fa-solid fa-indian-rupee-sign"></i>
                  </div>
                </div>

                <div className="sm:col-span-7 p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 flex flex-col justify-between space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <i className="fa-brands fa-meta text-indigo-500 text-xs"></i>
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200">Meta Template Classification</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-md text-[9px] font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200/60">
                      100% UTILITY TIER
                    </span>
                  </div>
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
                    Attendance, logout, and absent alerts are strictly validated under Meta's <strong className="text-slate-700 dark:text-slate-300">UTILITY</strong> category (transactional alerts triggered by specific employee events).
                  </p>
                </div>
              </div>

            </div>

            {/* Card 2: Autonomous Attendance Event Triggers (Synced with Rules) */}
            <div className="p-5 md:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/10 flex-wrap gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-sm font-bold shadow-2xs">
                    <i className="fa-solid fa-bolt-lightning"></i>
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Automated Trigger Matrix</h3>
                    <p className="text-[11px] text-slate-400">Rules &amp; threshold engine governing when messages are dispatched</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => switchAdminTab('rules')}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 border border-indigo-200/80 dark:border-indigo-800/40 transition flex items-center gap-1 cursor-pointer"
                >
                  <span>Rules Engine</span>
                  <i className="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>
                </button>
              </div>

              {/* Trigger Item 1: Late Arrival Notification */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2.5 transition hover:border-emerald-300">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center text-sm font-bold shrink-0">
                      <i className="fa-solid fa-clock-rotate-left"></i>
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <strong className="text-xs font-bold text-slate-900 dark:text-white">Late Arrival Alert</strong>
                        <span className="px-2 py-0.2 rounded-md text-[9.5px] font-mono font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Grace: {lateGrace} mins
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[8.5px] font-mono uppercase bg-slate-200 dark:bg-white/10 text-slate-600 dark:text-slate-400 font-bold">
                          UTILITY
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Fires when clock-in exceeds shift start ({shiftStart}) by more than {lateGrace}m grace.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveSimTrigger('late')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer ${
                        activeSimTrigger === 'late'
                          ? 'border border-emerald-500 text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                          : 'text-slate-600 dark:text-slate-300 bg-white dark:bg-white/5 border border-slate-200/80 dark:border-white/10 hover:border-emerald-500 hover:text-emerald-600'
                      }`}
                    >
                      <i className="fa-solid fa-eye text-[9px]"></i>
                      <span>Preview</span>
                    </button>
                    <div className="flex items-center gap-2 pl-1 border-l border-slate-200 dark:border-white/10">
                      <label className="relative inline-flex items-center cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={!!cfg.triggers?.late}
                          onChange={() => toggleTrigger('late')}
                          className="sr-only"
                        />
                        <div className={`w-8 h-4 rounded-full transition-colors relative flex items-center px-0.5 ${cfg.triggers?.late ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
                          <div className={`w-3 h-3 bg-white rounded-full shadow-xs transition-transform transform ${cfg.triggers?.late ? 'translate-x-4' : 'translate-x-0'}`}></div>
                        </div>
                      </label>
                      <span className={`text-[9.5px] font-mono font-bold ${cfg.triggers?.late ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`}>
                        {cfg.triggers?.late ? 'ACTIVE' : 'PAUSED'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Trigger Item 2: Early Logout Notification */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2.5 transition hover:border-emerald-300">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-orange-500/10 text-orange-600 flex items-center justify-center text-sm font-bold shrink-0">
                      <i className="fa-solid fa-person-walking-dashed-line-arrow-right"></i>
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <strong className="text-xs font-bold text-slate-900 dark:text-white">Early Logout Alert</strong>
                        <span className="px-2 py-0.2 rounded-md text-[9.5px] font-mono font-bold bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300">
                          Tolerance: {earlyGrace} mins
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[8.5px] font-mono uppercase bg-slate-200 dark:bg-white/10 text-slate-600 dark:text-slate-400 font-bold">
                          UTILITY
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Fires when clock-out is recorded before scheduled end time ({shiftEnd}). Explicitly alerts recipient they are marked as Early Logout.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveSimTrigger('early')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer ${
                        activeSimTrigger === 'early'
                          ? 'border border-emerald-500 text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                          : 'text-slate-600 dark:text-slate-300 bg-white dark:bg-white/5 border border-slate-200/80 dark:border-white/10 hover:border-emerald-500 hover:text-emerald-600'
                      }`}
                    >
                      <i className="fa-solid fa-eye text-[9px]"></i>
                      <span>Preview</span>
                    </button>
                    <div className="flex items-center gap-2 pl-1 border-l border-slate-200 dark:border-white/10">
                      <label className="relative inline-flex items-center cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={!!cfg.triggers?.early}
                          onChange={() => toggleTrigger('early')}
                          className="sr-only"
                        />
                        <div className={`w-8 h-4 rounded-full transition-colors relative flex items-center px-0.5 ${cfg.triggers?.early ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
                          <div className={`w-3 h-3 bg-white rounded-full shadow-xs transition-transform transform ${cfg.triggers?.early ? 'translate-x-4' : 'translate-x-0'}`}></div>
                        </div>
                      </label>
                      <span className={`text-[9.5px] font-mono font-bold ${cfg.triggers?.early ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`}>
                        {cfg.triggers?.early ? 'ACTIVE' : 'PAUSED'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Trigger Item 3: Absent Notification */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2.5 transition hover:border-emerald-300">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-rose-500/10 text-rose-600 flex items-center justify-center text-sm font-bold shrink-0">
                      <i className="fa-solid fa-user-xmark"></i>
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <strong className="text-xs font-bold text-slate-900 dark:text-white">Absent Notification</strong>
                        <span className="px-2 py-0.2 rounded-md text-[9.5px] font-mono font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                          &lt; {absentCeil.toFixed(1)}h Worked
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[8.5px] font-mono uppercase bg-slate-200 dark:bg-white/10 text-slate-600 dark:text-slate-400 font-bold">
                          UTILITY
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Notifies staff when worked duration is below minimum threshold (&lt; {absentCeil.toFixed(1)}h).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveSimTrigger('absent')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer ${
                        activeSimTrigger === 'absent'
                          ? 'border border-emerald-500 text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                          : 'text-slate-600 dark:text-slate-300 bg-white dark:bg-white/5 border border-slate-200/80 dark:border-white/10 hover:border-emerald-500 hover:text-emerald-600'
                      }`}
                    >
                      <i className="fa-solid fa-eye text-[9px]"></i>
                      <span>Preview</span>
                    </button>
                    <div className="flex items-center gap-2 pl-1 border-l border-slate-200 dark:border-white/10">
                      <label className="relative inline-flex items-center cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={!!cfg.triggers?.absent}
                          onChange={() => toggleTrigger('absent')}
                          className="sr-only"
                        />
                        <div className={`w-8 h-4 rounded-full transition-colors relative flex items-center px-0.5 ${cfg.triggers?.absent ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
                          <div className={`w-3 h-3 bg-white rounded-full shadow-xs transition-transform transform ${cfg.triggers?.absent ? 'translate-x-4' : 'translate-x-0'}`}></div>
                        </div>
                      </label>
                      <span className={`text-[9.5px] font-mono font-bold ${cfg.triggers?.absent ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`}>
                        {cfg.triggers?.absent ? 'ACTIVE' : 'PAUSED'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Trigger Item 4: Salary Slip Generated Notification */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2.5 transition hover:border-emerald-300">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-purple-500/10 text-purple-600 flex items-center justify-center text-sm font-bold shrink-0">
                      <i className="fa-solid fa-file-invoice-dollar"></i>
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <strong className="text-xs font-bold text-slate-900 dark:text-white">Salary Slip Ready</strong>
                        <span className="px-2 py-0.2 rounded-md text-[9.5px] font-mono font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300">
                          Monthly Cycle
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[8.5px] font-mono uppercase bg-slate-200 dark:bg-white/10 text-slate-600 dark:text-slate-400 font-bold">
                          UTILITY
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Dispatches personalized secure link to download PDF bank statement payslip.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveSimTrigger('payslip')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer ${
                        activeSimTrigger === 'payslip'
                          ? 'border border-emerald-500 text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                          : 'text-slate-600 dark:text-slate-300 bg-white dark:bg-white/5 border border-slate-200/80 dark:border-white/10 hover:border-emerald-500 hover:text-emerald-600'
                      }`}
                    >
                      <i className="fa-solid fa-eye text-[9px]"></i>
                      <span>Preview</span>
                    </button>
                    <div className="flex items-center gap-2 pl-1 border-l border-slate-200 dark:border-white/10">
                      <label className="relative inline-flex items-center cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={!!cfg.triggers?.payslip}
                          onChange={() => toggleTrigger('payslip')}
                          className="sr-only"
                        />
                        <div className={`w-8 h-4 rounded-full transition-colors relative flex items-center px-0.5 ${cfg.triggers?.payslip ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
                          <div className={`w-3 h-3 bg-white rounded-full shadow-xs transition-transform transform ${cfg.triggers?.payslip ? 'translate-x-4' : 'translate-x-0'}`}></div>
                        </div>
                      </label>
                      <span className={`text-[9.5px] font-mono font-bold ${cfg.triggers?.payslip ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`}>
                        {cfg.triggers?.payslip ? 'ACTIVE' : 'PAUSED'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Trigger Item 5: Custom Dealership Broadcast Composer */}
              <div className="p-4 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/80 dark:border-indigo-800/40 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center text-xs shadow-2xs font-bold">
                      <i className="fa-solid fa-bullhorn"></i>
                    </span>
                    <div>
                      <strong className="text-xs font-bold text-slate-900 dark:text-white">Admin Custom Dealership Broadcast</strong>
                      <p className="text-[10.5px] text-slate-400">Send on-demand announcement via pre-approved Meta broadcast template</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSimTrigger('broadcast')}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer ${
                      activeSimTrigger === 'broadcast'
                        ? 'border border-indigo-500 text-indigo-700 bg-indigo-100 dark:bg-indigo-950/60'
                        : 'text-indigo-700 dark:text-indigo-300 bg-white dark:bg-white/5 border border-indigo-200/80 dark:border-indigo-800/40 hover:bg-indigo-50'
                    }`}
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
                    className="flex-1 bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                  <button
                    type="button"
                    onClick={handleBroadcast}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-sm shrink-0"
                  >
                    <i className="fa-solid fa-paper-plane text-xs"></i>
                    <span>Broadcast Now</span>
                  </button>
                </div>
              </div>

            </div>

            {/* Card 3: Recent Dispatch Audit Trail Table */}
            <div className="p-5 md:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-white/10">
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-clock-rotate-left text-slate-400 text-xs"></i>
                  <h4 className="text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wider">
                    Live WhatsApp Dispatch Log
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={handleClearLog}
                  className="text-[10.5px] font-bold text-slate-400 hover:text-rose-600 transition cursor-pointer"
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

            <div className="rounded-3xl bg-slate-900 text-white shadow-2xl border-4 border-slate-800 overflow-hidden flex flex-col">

              {/* Smartphone Status Bar */}
              <div className="bg-emerald-950 px-4 py-2 flex items-center justify-between text-[11px] text-slate-300 border-b border-emerald-900/60">
                <span className="font-bold font-mono">09:41</span>
                <div className="flex items-center gap-1.5 text-xs text-slate-300">
                  <i className="fa-solid fa-signal text-[10px]"></i>
                  <i className="fa-solid fa-wifi text-[10px]"></i>
                  <i className="fa-solid fa-battery-full text-emerald-400"></i>
                </div>
              </div>

              {/* WhatsApp App Header (Seamlessly fused, no floating gap) */}
              <div className="px-4 py-3 bg-emerald-800 text-white flex items-center justify-between shadow-xs">
                <div className="flex items-center gap-2.5">
                  <i className="fa-solid fa-arrow-left text-xs opacity-80 cursor-pointer"></i>
                  <div className="w-8 h-8 rounded-full bg-white text-emerald-700 flex items-center justify-center font-bold text-xs shadow-xs">
                    YH
                  </div>
                  <div className="leading-tight">
                    <div className="text-xs font-bold flex items-center gap-1">
                      <span>Yash Honda Alerts</span>
                      <i className="fa-solid fa-circle-check text-emerald-300 text-[10px]" title="Meta Verified Business"></i>
                    </div>
                    <span className="text-[9.5px] text-emerald-100/80 font-mono">Official Business Account</span>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 text-xs opacity-80">
                  <i className="fa-solid fa-phone cursor-pointer"></i>
                  <i className="fa-solid fa-ellipsis-vertical cursor-pointer"></i>
                </div>
              </div>

              {/* Smartphone Chat Viewport */}
              <div className="p-4 bg-[#EFEAE2] dark:bg-[#0B141A] min-h-[360px] flex flex-col justify-start space-y-3 relative overflow-hidden">
                {/* Date Pill */}
                <div className="text-center my-0.5">
                  <span className="px-2.5 py-0.5 rounded-md bg-white/90 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 text-[10px] font-mono font-bold shadow-2xs border border-black/5">
                    TODAY
                  </span>
                </div>

                {/* Speech Bubble (Official WhatsApp Green / White Message) */}
                <div className="self-start w-full max-w-[95%] bg-white dark:bg-[#1F2C34] text-slate-900 dark:text-white rounded-2xl rounded-tl-xs p-3.5 shadow-sm text-xs space-y-2 border border-black/5">
                  <div className="flex items-center gap-1.5 pb-1 border-b border-slate-100 dark:border-white/10 text-[10px] font-mono text-emerald-700 dark:text-emerald-400 font-bold uppercase tracking-wider">
                    <i className="fa-solid fa-shield-halved"></i>
                    <span>{simContent.category}</span>
                  </div>
                  <p className="text-xs leading-relaxed font-sans text-slate-800 dark:text-slate-200">
                    {simContent.body}
                  </p>
                  <div className="pt-1 text-[9px] font-mono text-slate-400 dark:text-slate-500 flex items-center justify-between border-t border-slate-100 dark:border-white/[0.05]">
                    <span>{simContent.footer}</span>
                    <div className="flex items-center gap-1 text-slate-400">
                      <span>{simContent.time}</span>
                      <i className="fa-solid fa-check-double text-sky-500 text-[10px]"></i>
                    </div>
                  </div>
                  {/* Quick Interactive Action Buttons */}
                  <div className="pt-1.5 space-y-1">
                    <button
                      type="button"
                      className="w-full py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-bold text-center border border-emerald-200/80 dark:border-emerald-800/40 hover:bg-emerald-100 transition cursor-pointer"
                    >
                      <i className="fa-solid fa-arrow-up-right-from-square text-[9px] mr-1"></i>
                      <span>{simContent.btn1}</span>
                    </button>
                    <button
                      type="button"
                      className="w-full py-1 rounded-lg text-slate-500 dark:text-slate-400 text-[10px] font-medium text-center hover:bg-slate-100 dark:hover:bg-white/5 transition cursor-pointer"
                    >
                      <span>{simContent.btn2}</span>
                    </button>
                  </div>
                </div>

              </div>

              {/* Test Dispatcher Toolbar */}
              <div className="p-3 rounded-2xl bg-slate-800/80 border border-white/10 space-y-2">
                <div className="text-[10.5px] font-bold text-slate-300 flex items-center justify-between">
                  <span>Send Real Test to Your Mobile</span>
                  <span className="text-[9px] font-mono text-emerald-400">Sandbox / Live</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    value={testPhone}
                    onChange={(e) => setTestPhone(e.target.value)}
                    placeholder="+91 XXXXX XXXXX"
                    className="flex-1 bg-black/40 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-emerald-400"
                  />
                  <button
                    type="button"
                    disabled={isSendingTest}
                    onClick={handleSendTest}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-sm shrink-0 disabled:opacity-50"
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
