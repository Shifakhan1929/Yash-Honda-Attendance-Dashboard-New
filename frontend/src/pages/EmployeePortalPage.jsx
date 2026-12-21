// Employee Self-Service (ESS) PWA Portal matching dashboard-v1.html lines 3195-3385 & 1069720-1070500

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useOrgStore, useRealtimeTick } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import { useRules } from '../context/RulesContext';
import { useModal } from '../context/ModalContext';
import { MONTHS, CURRENT_YEAR } from '../utils/constants';
import ModalPortal from '../components/common/ModalPortal';
import { getEmployeeDayBiometric } from '../utils/attendanceCalculations';
import { isEmployeeInactive } from '../utils/dateHelpers';
import {
  fetchEmployeeDirectory,
  fetchEmployeeNotifications,
  markEmployeeNotificationsRead,
  fetchMyGeofenceAccess
} from '../api/apiClient';
import RemoteLoginSheet from '../components/common/RemoteLoginSheet';
import { ensureDefaultBrowserPushNotifications } from '../utils/pwaPushClient';
import SpecialShiftTag from '../components/common/SpecialShiftTag';
import { SUITE_VIEWS } from '../utils/navigationRegistry';
import { buildTodayStatusContent, getLedgerStatusExplanation, resolveEssDayStatus } from '../utils/essStatusMessages';

function formatNotifIstTime(isoValue) {
  if (!isoValue) return '';
  try {
    const dt = new Date(isoValue);
    if (isNaN(dt.getTime())) return '';
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(dt);
  } catch {
    return String(isoValue).slice(0, 16);
  }
}

export default function EmployeePortalPage() {
  const {
    allRosterEmployees,
    selectedMonthIdx,
    switchMonth,
    currentActiveDay,
    currentOrgKey,
    shifts,
    leaves,
    leavesLoading,
    reloadLeaves,
    applyLeave,
    portalPreviewEmp,
    portalNavOrigin,
    returnToEmployeePortal,
    switchView,
    reloadFromCloud
  } = useOrgStore();
  const { currentUser, isEmployee, logout, hasRbacPermission } = useAuth();
  const { rules } = useRules();
  const { openModal, toast } = useModal();

  const canReturnToPortal = !isEmployee && (
    portalNavOrigin?.source === 'employee-portal' ||
    portalNavOrigin?.source === 'leave-management' ||
    portalNavOrigin?.source === 'muster-matrix'
  );

  const visibleConsoleViews = useMemo(() => {
    if (isEmployee) return [];
    const roleVal = currentUser?.role || 'Employee';
    return SUITE_VIEWS.filter((v) => v.checkVisible({ userRole: roleVal, hasRbacPermission }));
  }, [isEmployee, currentUser?.role, hasRbacPermission]);

  const consoleMeta = useMemo(() => {
    if (isEmployee || canReturnToPortal || visibleConsoleViews.length === 0) return null;
    const roleLower = String(currentUser?.role || '').trim().toLowerCase();
    const label = roleLower === 'admin'
      ? 'Admin Console'
      : roleLower === 'manager'
        ? 'Manager Console'
        : roleLower === 'hr'
          ? 'HR Console'
          : 'Admin Console';
    const targetView = visibleConsoleViews.some((v) => v.id === 'executive-muster')
      ? 'executive-muster'
      : visibleConsoleViews.some((v) => v.id === 'muster-matrix')
        ? 'muster-matrix'
        : visibleConsoleViews[0].id;
    return { label, targetView };
  }, [isEmployee, canReturnToPortal, visibleConsoleViews, currentUser?.role]);

  const [activeEssScreen, setActiveEssScreen] = useState('report'); // 'today' | 'report'

  useEffect(() => {
    setActiveEssScreen('report');
  }, [portalNavOrigin, isEmployee]);
  const [essDisplayMode, setEssDisplayMode] = useState('table'); // 'table' | 'leaves'
  const [kpiFilter, setKpiFilter] = useState(null); // null | 'P' | 'A' | 'HD' | 'MP' | 'LT'

  // Notifications are mandatory / default-enabled for employees (no employee toggle controls).
  // Automatically register browser Web Push silently when permitted or on first portal interaction.
  useEffect(() => {
    if (!isEmployee) return undefined;
    const orgKey = currentOrgKey || currentUser?.orgKey || 'yashhonda';
    let cancelled = false;
    let firstTapHandler = null;

    const triggerEnsurePush = async () => {
      const res = await ensureDefaultBrowserPushNotifications({ orgKey, skipSundays: false }).catch(() => null);
      if (cancelled) return;
      if (res && !res.ok && typeof window !== 'undefined' && typeof Notification !== 'undefined' && Notification.permission === 'default' && !firstTapHandler) {
        firstTapHandler = () => {
          window.removeEventListener('pointerdown', firstTapHandler);
          firstTapHandler = null;
          if (!cancelled) {
            ensureDefaultBrowserPushNotifications({ orgKey, skipSundays: false }).catch(() => {});
          }
        };
        window.addEventListener('pointerdown', firstTapHandler, { once: true });
      }
    };

    triggerEnsurePush();
    return () => {
      cancelled = true;
      if (firstTapHandler && typeof window !== 'undefined') {
        window.removeEventListener('pointerdown', firstTapHandler);
      }
    };
  }, [isEmployee, currentOrgKey, currentUser?.orgKey]);

  // Geofenced Remote Login / Logout State (Mock B)
  const [myGeofence, setMyGeofence] = useState({ enabled: false, allowedLocations: [], todayHasIn: false, todayHasOut: false });
  const [isRemoteSheetOpen, setIsRemoteSheetOpen] = useState(false);

  const loadMyGeofence = React.useCallback(() => {
    const orgKey = currentOrgKey || currentUser?.orgKey || 'yashhonda';
    fetchMyGeofenceAccess(orgKey)
      .then((res) => {
        if (res && res.ok) {
          setMyGeofence({
            enabled: Boolean(res.enabled),
            allowedLocations: Array.isArray(res.allowedLocations) ? res.allowedLocations : [],
            todayHasIn: Boolean(res.todayHasIn),
            todayHasOut: Boolean(res.todayHasOut)
          });
        }
      })
      .catch(() => {});
  }, [currentOrgKey, currentUser?.orgKey]);

  useEffect(() => {
    loadMyGeofence();
  }, [loadMyGeofence]);

  // Employee Directory (Google-style live search) State
  const [isDirectoryOpen, setIsDirectoryOpen] = useState(false);
  const [directoryQuery, setDirectoryQuery] = useState('');
  const [selectedDirectoryEmp, setSelectedDirectoryEmp] = useState(null);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [remoteDirectory, setRemoteDirectory] = useState(null);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const directoryInputRef = useRef(null);

  useEffect(() => {
    if (isDirectoryOpen) {
      const t = setTimeout(() => directoryInputRef.current?.focus(), 60);
      return () => clearTimeout(t);
    }
  }, [isDirectoryOpen]);

  // Leave Management State
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState(false);

  // Employee Notification History State
  const [isNotifModalOpen, setIsNotifModalOpen] = useState(false);
  const [notifHistory, setNotifHistory] = useState([]);
  const [notifUnreadCount, setNotifUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState('');
  const [notifFilter, setNotifFilter] = useState('all'); // 'all' | 'push' | 'whatsapp'
  const [expandedNotifId, setExpandedNotifId] = useState(null);
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const [leaveSuccess, setLeaveSuccess] = useState('');
  const [leaveForm, setLeaveForm] = useState({
    leaveType: 'Casual Leave',
    fromDate: '',
    toDate: '',
    durationType: 'FULL_DAY',
    halfDaySession: 'FIRST_HALF',
    reason: ''
  });

  // Determine active employee record strictly scoped to authenticated user or Admin preview selection
  const currentEmp = useMemo(() => {
    if (!allRosterEmployees || allRosterEmployees.length === 0) return null;
    const targetIdentity = (!isEmployee && portalPreviewEmp) ? portalPreviewEmp : currentUser;
    const matchUser = allRosterEmployees.find(e =>
      (targetIdentity?.punch && String(e.punc) === String(targetIdentity.punch)) ||
      (targetIdentity?.empKey && (String(e.empKey) === String(targetIdentity.empKey) || String(e.punc) === String(targetIdentity.empKey) || String(e.id) === String(targetIdentity.empKey))) ||
      (e.name && targetIdentity?.name && e.name.toLowerCase() === targetIdentity.name.toLowerCase())
    );
    const base = matchUser || (!isEmployee ? allRosterEmployees[0] : null);

    if (base) {
      return {
        ...base,
        name: base.name || targetIdentity?.name || 'Employee',
        punc: base.punc || targetIdentity?.punch || base.sl || '—',
        loc: base.loc || targetIdentity?.location || targetIdentity?.loc || 'Main Branch',
        desig: base.desig || targetIdentity?.desig || 'Staff',
        dept: base._deptName || base.dept || targetIdentity?.dept || 'Workshop',
        days: { ...(base.days || {}) }
      };
    }
    return null;
  }, [allRosterEmployees, currentUser, isEmployee, portalPreviewEmp]);

  const notifTargetOrgKey = currentOrgKey || currentUser?.orgKey || 'yashhonda';
  const notifTargetEmpKey = !isEmployee
    ? String(currentEmp?.empKey || currentEmp?.id || portalPreviewEmp?.empKey || portalPreviewEmp?.id || '').trim()
    : '';

  const loadNotificationHistory = async ({ silent = false } = {}) => {
    if (!currentUser) return null;
    if (!silent) {
      setNotifLoading(true);
      setNotifError('');
    }
    try {
      const res = await fetchEmployeeNotifications({
        orgKey: notifTargetOrgKey,
        empKey: notifTargetEmpKey,
        limit: 50
      });
      if (res && res.ok) {
        setNotifHistory(Array.isArray(res.items) ? res.items : []);
        setNotifUnreadCount(Number(res.unreadCount || 0));
      } else if (!silent) {
        setNotifError((res && res.error) || 'Failed to load notification history.');
      }
      return res;
    } catch (err) {
      if (!silent) {
        setNotifError(err?.message || 'Unable to load notification history.');
      }
      return null;
    } finally {
      if (!silent) {
        setNotifLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!currentUser) return undefined;
    loadNotificationHistory({ silent: true });
    const intervalId = setInterval(() => {
      loadNotificationHistory({ silent: true });
    }, 60000);
    return () => clearInterval(intervalId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifTargetOrgKey, notifTargetEmpKey, currentUser?.userKey]);

  const portalTick = useRealtimeTick(['all', 'employee', 'attendance']);
  useEffect(() => {
    if (portalTick > 0 && currentUser) {
      setRemoteDirectory(null);
      loadNotificationHistory({ silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalTick]);

  const openNotificationHistory = async () => {
    setNotifFilter('all');
    setIsNotifModalOpen(true);
    const res = await loadNotificationHistory({ silent: false });
    if (isEmployee && res && res.ok) {
      setNotifUnreadCount(0);
      markEmployeeNotificationsRead({ orgKey: notifTargetOrgKey }).catch(() => {});
    }
  };

  const filteredNotifications = useMemo(() => {
    if (notifFilter === 'all') return notifHistory;
    return notifHistory.filter((item) => String(item.channel || '').toLowerCase() === notifFilter);
  }, [notifHistory, notifFilter]);

  const curMonth = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', year: CURRENT_YEAR, days: 30 };
  const daysInMonth = curMonth.days || 30;
  const targetYear = curMonth.year || CURRENT_YEAR;

  // Accurate calendar weekdays and Sunday detection for the selected month
  const firstDayDate = useMemo(() => new Date(targetYear, selectedMonthIdx, 1), [targetYear, selectedMonthIdx]);
  const leadingBlanks = useMemo(() => firstDayDate.getDay(), [firstDayDate]); // 0=Sun, 1=Mon...

  const sundays = useMemo(() => {
    const sunList = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dayDate = new Date(targetYear, selectedMonthIdx, d);
      if (dayDate.getDay() === 0) sunList.push(d);
    }
    return sunList;
  }, [targetYear, selectedMonthIdx, daysInMonth]);

  // Today biometric details
  const todayDayNum = currentActiveDay || 26;
  const isTodaySun = sundays.includes(todayDayNum);
  const todayBio = useMemo(() => {
    return getEmployeeDayBiometric(currentEmp, todayDayNum, rules, isTodaySun);
  }, [currentEmp, todayDayNum, rules, isTodaySun]);

  // Scheduled Shift Times (Start / End) - resolve live assigned/scheduled/weekday shift before legacy fallback
  const [scheduledIn, scheduledOut] = useMemo(() => {
    const shiftLookup = new Map((shifts || []).map(s => [s.shift_id, s]));
    const todayDate = new Date(targetYear, selectedMonthIdx, todayDayNum);
    const todayIso = `${targetYear}-${String(selectedMonthIdx + 1).padStart(2, '0')}-${String(todayDayNum).padStart(2, '0')}`;
    const dow = todayDate.getDay();

    // 1. Date-specific schedule override
    const schedId = currentEmp?.shiftSchedules?.[todayIso];
    if (schedId && shiftLookup.has(schedId)) {
      const s = shiftLookup.get(schedId);
      if (s?.start_time && s?.end_time) return [s.start_time, s.end_time];
    }

    // 2. Weekday-specific or primary assigned shift from employee_shifts
    if (Array.isArray(currentEmp?.assignedShifts) && currentEmp.assignedShifts.length > 0) {
      const sorted = [...currentEmp.assignedShifts].sort((a, b) => (a.slotOrder || 1) - (b.slotOrder || 1));
      const matched = sorted.find(a => Array.isArray(a.applicableDays) && a.applicableDays.includes(dow))
        || sorted.find(a => a.isPrimary)
        || sorted[0];
      if (matched && shiftLookup.has(matched.shiftId)) {
        const s = shiftLookup.get(matched.shiftId);
        if (s?.start_time && s?.end_time) return [s.start_time, s.end_time];
      }
    }

    // 3. Explicit shift string on employee record
    if (currentEmp?.shift && currentEmp.shift.includes('-')) {
      const parts = currentEmp.shift.split('-').map(s => s.trim());
      if (parts.length === 2 && parts[0] && parts[1]) return [parts[0], parts[1]];
    }

    // 4. Historical day_details shiftInfo fallback
    if (todayBio?.shiftInfo?.start && todayBio?.shiftInfo?.end) {
      return [todayBio.shiftInfo.start, todayBio.shiftInfo.end];
    }

    return [rules?.shiftStartTime || '09:30', rules?.shiftEndTime || '18:30'];
  }, [currentEmp, shifts, targetYear, selectedMonthIdx, todayDayNum, rules, todayBio]);

  const scheduledSpanMinutes = useMemo(() => {
    if (todayBio?.requiredMinutes > 0) return todayBio.requiredMinutes;
    const toMins = (t) => {
      const p = String(t || '').trim().split(':').map(Number);
      return (p.length >= 2 && !isNaN(p[0]) && !isNaN(p[1])) ? (p[0] * 60 + p[1]) : null;
    };
    const s = toMins(scheduledIn);
    const e = toMins(scheduledOut);
    if (s === null || e === null) return 0;
    return e > s ? (e - s) : ((1440 - s) + e);
  }, [todayBio?.requiredMinutes, scheduledIn, scheduledOut]);

  const todayRaw = String((currentEmp?.days || {})[String(todayDayNum)] || (currentEmp?.days || {})[todayDayNum] || todayBio.status || '').trim();
  const todayStatus = resolveEssDayStatus({
    bio: todayBio,
    rawCode: todayRaw,
    emp: currentEmp,
    rules,
    scheduledSpanMinutes
  }).toUpperCase();
  const todayDayDetail = currentEmp?.dayDetails?.[String(todayDayNum)] || currentEmp?.dayDetails?.[todayDayNum] || null;

  // Dynamic status-based background, theme colors, and explanatory status guidance
  const todayTheme = useMemo(() => buildTodayStatusContent({
    todayStatus,
    todayRaw,
    todayBio,
    dayDetail: todayDayDetail,
    scheduledIn,
    scheduledOut,
    scheduledSpanMinutes,
    rules
  }), [todayStatus, todayRaw, todayBio, todayDayDetail, scheduledIn, scheduledOut, scheduledSpanMinutes, rules]);

  // Punch and Duration Display Values (never fabricate fake punch times)
  const displayInTime = todayBio.inTime || '--:--';
  const displayOutTime = todayBio.outTime || '--:--';
  const displayDuration = todayBio.duration || '00:00';

  // Monthly breakdown counts and daily ledger rows
  const { monthStats, ledgerRows } = useMemo(() => {
    let p = 0, a = 0, hd = 0, mp = 0, lt = 0;
    const rows = [];
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    for (let d = 1; d <= daysInMonth; d++) {
      const dayDate = new Date(targetYear, selectedMonthIdx, d);
      const dayOfWeekIdx = dayDate.getDay();
      const dayName = dayNames[dayOfWeekIdx];
      const isSun = (dayOfWeekIdx === 0);

      const rawCode = String((currentEmp?.days || {})[String(d)] || (currentEmp?.days || {})[d] || '').trim();
      const bio = getEmployeeDayBiometric(currentEmp, d, rules, isSun);
      const displayStatus = resolveEssDayStatus({
        bio,
        rawCode,
        emp: currentEmp,
        rules,
        scheduledSpanMinutes
      });
      const uSt = displayStatus.toUpperCase();

      if (/\b(PL|CL|SL|EL|L|LEAVE|HDL)\b/i.test(uSt)) {
        // Leave days are not counted as absent
      } else if (/\b(H|HOLIDAY)\b/i.test(uSt)) {
        // Public holidays are not counted as absent
      } else if (/\b(P|PRESENT)\b/i.test(uSt)) p++;
      else if (/\b(HD|HALF)\b/i.test(uSt)) hd++;
      else if (/\b(MP|MISSING)\b/i.test(uSt)) mp++;
      else if (/\b(WO|SWO)\b/i.test(uSt)) {
        // Week off days are not counted as absent or missing punch
      }
      else if (/\b(A|ABSENT|LOP)\b/i.test(uSt) || (!bio.inTime && !bio.outTime && uSt !== '-')) a++;

      if (bio.lateMin > 0 || /LT|LATE/.test(uSt)) lt++;

      rows.push({
        day: d,
        padDay: String(d).padStart(2, '0'),
        dayName,
        dayOfWeekIdx,
        isSun,
        inTime: bio.inTime,
        outTime: bio.outTime,
        duration: bio.duration,
        lateMin: bio.lateMin,
        earlyMin: bio.earlyMin,
        status: displayStatus
      });
    }

    return {
      monthStats: { p, a, hd, mp, lt },
      ledgerRows: rows
    };
  }, [currentEmp, daysInMonth, targetYear, selectedMonthIdx, rules]);

  // Initials for avatar
  const initials = useMemo(() => {
    if (!currentEmp?.name) return 'EP';
    const parts = currentEmp.name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return (parts[0] ? parts[0].slice(0, 2) : 'EP').toUpperCase();
  }, [currentEmp]);

  // Directory Search: Ranked Google-style live suggestions from full active org directory
  const directoryList = useMemo(() => {
    if (Array.isArray(remoteDirectory) && remoteDirectory.length > 0) {
      return remoteDirectory;
    }
    return (allRosterEmployees || [])
      .filter(e => e && e.name && !isEmployeeInactive(e))
      .map(e => ({
        key: String(e.empKey || e.id || e.punc || e.name),
        name: String(e.name || '').trim(),
        punch: String(e.punc || e.sl || '').trim(),
        phone: String(e.phone || e.mobile || e.mob || '').trim(),
        dept: String(e._deptName || e.dept || '').trim(),
        desig: String(e.desig || '').trim(),
        loc: String(e.loc || '').trim()
      }));
  }, [remoteDirectory, allRosterEmployees]);

  const directorySuggestions = useMemo(() => {
    const q = directoryQuery.trim().toLowerCase();
    if (!q) return directoryList.slice(0, 8);

    const scored = [];
    for (const emp of directoryList) {
      const nameL = String(emp.name || '').toLowerCase();
      const punchL = String(emp.punch || '').toLowerCase();
      const deptL = String(emp.dept || '').toLowerCase();
      const desigL = String(emp.desig || '').toLowerCase();
      const locL = String(emp.loc || '').toLowerCase();
      const phoneL = String(emp.phone || '').toLowerCase();

      let score = 0;
      if (nameL.startsWith(q)) score = 100;
      else if (nameL.split(/\s+/).some(w => w.startsWith(q))) score = 80;
      else if (nameL.includes(q)) score = 60;
      else if (punchL === q) score = 55;
      else if (punchL.includes(q)) score = 45;
      else if (desigL.includes(q) || deptL.includes(q) || locL.includes(q)) score = 30;
      else if (phoneL.includes(q)) score = 20;

      if (score > 0) scored.push({ emp, score });
    }

    scored.sort((a, b) => b.score - a.score || a.emp.name.localeCompare(b.emp.name));
    return scored.slice(0, 12).map(s => s.emp);
  }, [directoryList, directoryQuery]);

  const openDirectory = () => {
    setDirectoryQuery('');
    setSelectedDirectoryEmp(null);
    setHighlightedIdx(0);
    setCopiedPhone(false);
    setIsDirectoryOpen(true);
    const orgKey = currentOrgKey || currentUser?.orgKey || 'yashhonda';
    setDirectoryLoading(true);
    fetchEmployeeDirectory(orgKey)
      .then((res) => {
        if (res && res.ok && Array.isArray(res.directory) && res.directory.length > 0) {
          setRemoteDirectory(res.directory);
        }
      })
      .catch(() => {})
      .finally(() => setDirectoryLoading(false));
  };

  const handleSelectDirectoryEmp = (emp) => {
    setSelectedDirectoryEmp(emp);
    setDirectoryQuery(emp.name);
    setCopiedPhone(false);
  };

  const handleCopyPhone = async (phone) => {
    if (!phone) return;
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  // Employee's Leave Requests
  const employeeLeaves = useMemo(() => {
    if (!leaves || !currentEmp) return [];
    const empPunc = String(currentEmp.punc || currentEmp.sl || '').trim();
    const empKeyAlt = empPunc ? `punc_${empPunc}` : '';
    const empName = String(currentEmp.name || '').trim().toLowerCase();
    return leaves.filter(l =>
      (empPunc && (
        String(l.punch_code || l.punch_id || '').trim() === empPunc ||
        String(l.emp_key || '').trim() === empPunc ||
        String(l.emp_key || '').trim() === empKeyAlt
      )) ||
      ((l.employee_name || l.emp_name) && String(l.employee_name || l.emp_name).trim().toLowerCase() === empName)
    );
  }, [leaves, currentEmp]);

  const handleLeaveSubmit = async (e) => {
    if (e) e.preventDefault();
    setLeaveError('');
    setLeaveSuccess('');

    if (!leaveForm.fromDate) {
      setLeaveError('Please select a From Date.');
      return;
    }
    const toDateVal = leaveForm.durationType === 'HALF_DAY' ? leaveForm.fromDate : (leaveForm.toDate || leaveForm.fromDate);
    if (toDateVal < leaveForm.fromDate) {
      setLeaveError('To Date cannot be earlier than From Date.');
      return;
    }
    if (!leaveForm.reason.trim()) {
      setLeaveError('Reason for leave is required.');
      return;
    }

    setLeaveSubmitting(true);
    try {
      const puncStr = String(currentEmp.punc || currentEmp.sl || '1042').trim();
      const res = await applyLeave({
        empKey: currentEmp.empKey || `punc_${puncStr}`,
        punchCode: puncStr,
        employeeName: currentEmp.name,
        department: currentEmp.dept || currentEmp._deptName || '',
        location: currentEmp.loc || '',
        leaveType: leaveForm.leaveType,
        fromDate: leaveForm.fromDate,
        toDate: toDateVal,
        durationType: leaveForm.durationType,
        halfDaySession: leaveForm.durationType === 'HALF_DAY' ? leaveForm.halfDaySession : null,
        reason: leaveForm.reason.trim()
      });

      if (res && res.ok) {
        setLeaveSuccess('Leave request submitted successfully!');
        setTimeout(() => {
          setIsLeaveModalOpen(false);
          setLeaveSuccess('');
          setLeaveForm({
            leaveType: 'Casual Leave',
            fromDate: '',
            toDate: '',
            durationType: 'FULL_DAY',
            halfDaySession: 'FIRST_HALF',
            reason: ''
          });
        }, 1200);
      } else {
        setLeaveError(res?.error || 'Failed to submit leave request.');
      }
    } catch (err) {
      setLeaveError(err.message || 'An error occurred while submitting.');
    } finally {
      setLeaveSubmitting(false);
    }
  };

  if (!currentEmp) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-slate-400">
        No employee roster available.
      </div>
    );
  }

  return (
    <div
      id="module-employee-portal"
      style={{
        ...(activeEssScreen === 'today' ? todayTheme.style : { backgroundColor: '#F8FAFC', colorScheme: 'light' }),
        maxWidth: '100vw',
        WebkitOverflowScrolling: 'touch',
        touchAction: 'pan-y'
      }}
      className="fixed inset-0 w-full overflow-y-auto overflow-x-hidden custom-scrollbar z-40 transition-all duration-500 text-slate-900"
    >
      {/* MONTHLY ATTENDANCE REPORT VIEW */}
      {activeEssScreen === 'today' && (
        <div id="ess-view-today" className="flex-1 min-h-full w-full flex flex-col justify-between p-3.5 sm:p-6 md:p-8 lg:p-10 relative z-10">
          {/* Top Bar: Back Button (Admin Preview) + Profile on Left, Date Pill & Controls on Right */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 w-full">
            <div className="flex items-center gap-3 md:gap-4 min-w-0">
              {canReturnToPortal && (
                <button
                  type="button"
                  onClick={returnToEmployeePortal}
                  id="ess-btn-back-to-portal"
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/20 hover:bg-white/30 active:scale-95 backdrop-blur-md border border-white/35 text-white text-xs font-extrabold tracking-wide shadow-md transition-all cursor-pointer shrink-0"
                  title="Back to Employee Portal list"
                >
                  <i className="fa-solid fa-arrow-left text-xs"></i>
                  <span>Back</span>
                </button>
              )}
              <div
                id="ess-hdr-avatar"
                className="w-12 h-12 md:w-14 md:h-14 rounded-full bg-white/15 backdrop-blur-md border border-white/35 text-white font-extrabold text-base md:text-lg flex items-center justify-center shadow-lg shrink-0"
              >
                {initials}
              </div>
              <div className="min-w-0">
                <h1 id="ess-hdr-name" className="text-xl md:text-2xl font-extrabold text-white tracking-tight leading-tight truncate">
                  {currentEmp.name || 'Employee Name'}
                </h1>
                <div className="flex items-center gap-2 text-xs md:text-sm text-white/75 font-mono truncate mt-0.5">
                  <span id="ess-hdr-punch">Employee #{currentEmp.punc || currentEmp.sl || '1042'}</span>
                  <span>&bull;</span>
                  <span id="ess-hdr-branch" className="truncate">{currentEmp.loc || currentEmp._deptName || 'Main Branch'}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap justify-between sm:justify-end w-full sm:w-auto">
              <div className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 rounded-xl bg-white/10 backdrop-blur-md border border-white/20 text-white text-xs font-mono font-medium shadow-xs">
                <i className="fa-regular fa-calendar text-xs"></i>
                <span id="ess-today-date-text">
                  Today &middot; {todayDayNum} {curMonth.short || curMonth.name.slice(0, 3)} {curMonth.year}
                </span>
              </div>

              <button
                type="button"
                onClick={openNotificationHistory}
                id="ess-btn-notifications"
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 backdrop-blur-md border border-white/30 text-white shadow-md transition-all cursor-pointer"
                title="Notification History"
                aria-label="Notification History"
              >
                <i className="fa-regular fa-bell text-sm"></i>
                {notifUnreadCount > 0 && (
                  <span
                    id="ess-notif-unread-badge"
                    className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 border-2 border-white text-white text-[10px] font-black font-mono flex items-center justify-center shadow-sm"
                  >
                    {notifUnreadCount > 9 ? '9+' : notifUnreadCount}
                  </span>
                )}
              </button>

              {logout && (
                <button
                  type="button"
                  onClick={() => logout()}
                  id="ess-btn-logout"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/20 hover:bg-rose-500 active:scale-95 backdrop-blur-md border border-white/35 text-white text-xs font-extrabold tracking-wide shadow-md transition-all cursor-pointer"
                  title="Sign out from employee session"
                >
                  <i className="fa-solid fa-arrow-right-from-bracket text-xs"></i>
                  <span>Logout</span>
                </button>
              )}
            </div>
          </div>

          {/* Center Hero: Status, Heading, Bento Punch Timestamps, and Action Buttons */}
          <div className="my-auto py-4 sm:py-6 text-center max-w-lg mx-auto w-full space-y-3.5 sm:space-y-4">
            {/* Status Pill - Compact crisp padding matching reference */}
            <div>
              <div
                id="ess-today-status-badge"
                style={{ padding: '9px 26px' }}
                className="inline-block rounded-2xl bg-white shadow-2xl"
              >
                <span
                  style={{ color: todayTheme.badgeColorHex }}
                  className="font-black text-2xl md:text-3xl font-mono tracking-wider block leading-none"
                >
                  {todayTheme.statusText}
                </span>
              </div>
            </div>

            {/* Title & Subtitle */}
            <div className="space-y-1.5">
              <h2 className="text-lg md:text-xl font-bold text-white tracking-tight">
                {todayTheme.titleText}
              </h2>
              <p id="ess-today-status-subtitle" className="text-xs md:text-sm text-white/90 font-medium leading-relaxed">
                {todayTheme.subtitleText}
              </p>
              {todayTheme.statusNote && (
                <div
                  id="ess-today-status-note"
                  className="mt-2.5 px-3.5 py-2.5 rounded-xl bg-white/10 backdrop-blur-sm border border-white/20 text-left text-[11.5px] md:text-xs text-white/90 font-normal leading-relaxed shadow-xs flex items-start gap-2"
                >
                  <i className="fa-solid fa-circle-info text-white/80 text-xs mt-0.5 shrink-0" aria-hidden="true"></i>
                  <span>{todayTheme.statusNote}</span>
                </div>
              )}
            </div>

            {/* Punch Timestamps Bento Grid */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 pt-1">
              <div className="p-3.5 sm:p-5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 text-white shadow-xs text-center">
                <span className="text-[10.5px] sm:text-[11px] font-mono font-bold uppercase tracking-wider text-white/70 block mb-1">
                  PUNCH IN
                </span>
                <strong id="ess-today-in-time" className="text-xl sm:text-2xl md:text-3xl font-mono font-black block my-0.5 sm:my-1">
                  {displayInTime}
                </strong>
                <span id="ess-today-in-sub" className="text-[11px] sm:text-xs text-white/70 font-mono block truncate">
                  Scheduled {scheduledIn}
                </span>
              </div>

              <div className="p-3.5 sm:p-5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 text-white shadow-xs text-center">
                <span className="text-[10.5px] sm:text-[11px] font-mono font-bold uppercase tracking-wider text-white/70 block mb-1">
                  PUNCH OUT
                </span>
                <strong id="ess-today-out-time" className="text-xl sm:text-2xl md:text-3xl font-mono font-black block my-0.5 sm:my-1">
                  {displayOutTime}
                </strong>
                <span id="ess-today-out-sub" className="text-[11px] sm:text-xs text-white/70 font-mono block truncate">
                  Scheduled {scheduledOut}
                </span>
              </div>
            </div>

            {/* Cross-Location Working Alert Badge if applicable */}
            {todayBio.isCrossLocation && (
              <div className="flex items-center justify-center pt-1">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold bg-amber-400 text-slate-950 uppercase tracking-wider shadow-sm animate-pulse">
                  <i className="fa-solid fa-arrows-split-up-and-left text-[9px]"></i>
                  Cross-Location Punch: {todayBio.inLocation} &rarr; {todayBio.outLocation}
                </span>
              </div>
            )}

            {/* Shift & Duration Info Row */}
            <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-white/80 font-mono px-1">
              <span id="ess-hdr-shift" className="flex items-center gap-1.5 flex-wrap">
                <i className="fa-regular fa-clock text-xs"></i>
                <span>Shift: {scheduledIn} - {scheduledOut}</span>
                {scheduledSpanMinutes > 0 && Math.abs(scheduledSpanMinutes - 540) > 1 && (
                  <SpecialShiftTag size="xs" variant="hero" />
                )}
                {Array.isArray(currentEmp?.assignedShifts) && currentEmp.assignedShifts.length > 1 && (
                  <span
                    className="px-1.5 py-0.2 rounded text-[8.5px] bg-white/25 font-bold"
                    title={currentEmp.assignedShifts.map(a => {
                      const s = (shifts || []).find(x => x.shift_id === a.shiftId);
                      const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                      const daysStr = Array.isArray(a.applicableDays) && a.applicableDays.length < 7
                        ? ` (${a.applicableDays.map(d => dayNames[d]).join(',')})`
                        : '';
                      return `${s ? `${s.name} ${s.start_time}-${s.end_time}` : a.shiftId}${daysStr}`;
                    }).join(' | ')}
                  >
                    +{currentEmp.assignedShifts.length - 1} shift{currentEmp.assignedShifts.length > 2 ? 's' : ''}
                  </span>
                )}
                {currentEmp?.isDynamicShift && (
                  <span className="px-1.5 py-0.2 rounded text-[8.5px] bg-white/20 font-bold">DYNAMIC</span>
                )}
              </span>
              <span id="ess-today-duration" className="font-semibold">
                Duration {displayDuration}
              </span>
            </div>

            {/* Action Stack */}
            <div className="pt-2 space-y-2.5">
              {/* See Attendance Report */}
              <button
                type="button"
                onClick={() => setActiveEssScreen('report')}
                id="ess-btn-see-report"
                className="w-full py-3.5 px-6 rounded-2xl bg-white hover:bg-slate-100 active:scale-98 text-slate-900 font-extrabold text-sm tracking-wide shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-chart-simple text-sm text-slate-700"></i>
                <span>See attendance report</span>
                <i className="fa-solid fa-arrow-right text-xs text-slate-700 ml-0.5"></i>
              </button>

              {/* 3. Employee Directory */}
              <button
                type="button"
                onClick={openDirectory}
                id="ess-btn-directory"
                className="w-full py-3.5 px-6 rounded-2xl bg-white/15 hover:bg-white/25 active:scale-98 text-white font-bold text-sm tracking-wide border border-white/35 backdrop-blur-md shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-address-book text-sm"></i>
                <span>Employee Directory</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SCREEN 2: MONTHLY ATTENDANCE REPORT VIEW (TABLE & MY LEAVES) */}
      {activeEssScreen === 'report' && (
        <div
          id="ess-view-report"
          style={{ maxWidth: '880px' }}
          className="p-3 sm:p-4 md:p-6 pb-20 space-y-3 sm:space-y-4 mx-auto w-full"
        >
          {/* Report Header with Back Button, Big Bold Heading, and Month Dropdown */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderTop: '4px solid #DC2626',
              boxShadow: '0 10px 30px -10px rgba(220, 38, 38, 0.12)'
            }}
            className="shrink-0 p-3.5 md:p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3.5">
              {canReturnToPortal && (
                <button
                  type="button"
                  onClick={returnToEmployeePortal}
                  style={{
                    backgroundColor: '#FEF2F2',
                    color: '#DC2626',
                    border: '1px solid #FECACA'
                  }}
                  className="w-10 h-10 rounded-xl flex items-center justify-center transition cursor-pointer shrink-0 hover:opacity-80"
                  title="Back to Employee Portal"
                >
                  <i className="fa-solid fa-arrow-left text-sm"></i>
                </button>
              )}
              <div>
                <h2
                  style={{ color: '#0F172A', fontSize: '1.25rem', fontWeight: 900, letterSpacing: '-0.02em' }}
                  className="leading-tight"
                >
                  Monthly Attendance Report
                </h2>
                {currentEmp?.name && (
                  <p className="text-[11px] font-bold text-slate-500 mt-0.5">
                    {currentEmp.name}{currentEmp.desig ? ` • ${currentEmp.desig}` : ''}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">

              {consoleMeta && (
                <button
                  type="button"
                  onClick={() => switchView(consoleMeta.targetView)}
                  id="ess-btn-admin-console"
                  style={{
                    background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                    color: '#FFFFFF',
                    border: '1px solid #B91C1C',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                  }}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-extrabold hover:opacity-95 active:scale-95 transition cursor-pointer"
                  title={`Open ${consoleMeta.label}`}
                >
                  <i className="fa-solid fa-gauge-high text-xs"></i>
                  <span>{consoleMeta.label}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => openModal('employeeDirectoryModal')}
                id="ess-btn-directory"
                style={{
                  backgroundColor: '#FEF2F2',
                  color: '#B91C1C',
                  border: '1px solid #FECACA'
                }}
                className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-extrabold hover:bg-red-100 active:scale-95 transition cursor-pointer shadow-2xs"
                title="Search Employee Directory"
              >
                <i className="fa-solid fa-address-book text-xs"></i>
                <span>Directory</span>
              </button>

              {myGeofence.enabled && (
                <button
                  type="button"
                  onClick={() => setIsRemoteSheetOpen(true)}
                  id="ess-btn-remote-login"
                  style={{
                    background: myGeofence.todayHasIn && !myGeofence.todayHasOut
                      ? 'linear-gradient(135deg, #0284C7, #0369A1)'
                      : 'linear-gradient(135deg, #EA1828, #B91C1C)',
                    color: '#FFFFFF',
                    border: myGeofence.todayHasIn && !myGeofence.todayHasOut ? '1px solid #0369A1' : '1px solid #B91C1C'
                  }}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-extrabold hover:opacity-95 active:scale-95 transition cursor-pointer shadow-sm"
                  title="Geofenced Remote Login / Logout"
                >
                  <i className="fa-solid fa-location-crosshairs text-xs"></i>
                  <span>{myGeofence.todayHasIn && !myGeofence.todayHasOut ? 'Remote logout' : 'Remote login'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={openNotificationHistory}
                id="ess-btn-notifications-report"
                style={{
                  backgroundColor: '#FEF2F2',
                  color: '#DC2626',
                  border: '1px solid #FECACA'
                }}
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-xl hover:bg-red-100 active:scale-95 transition cursor-pointer shadow-2xs"
                title="Notification History"
                aria-label="Notification History"
              >
                <i className="fa-regular fa-bell text-sm"></i>
                {notifUnreadCount > 0 && (
                  <span
                    className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 border-2 border-white text-white text-[10px] font-black font-mono flex items-center justify-center shadow-sm"
                  >
                    {notifUnreadCount > 9 ? '9+' : notifUnreadCount}
                  </span>
                )}
              </button>
              {/* Month Dropdown Selector */}
              <div className="relative">
                <select
                  id="ess-month-select"
                  value={selectedMonthIdx}
                  onChange={(e) => switchMonth(Number(e.target.value))}
                  style={{
                    backgroundColor: '#F8FAFC',
                    color: '#0F172A',
                    border: '1.5px solid #E2E8F0'
                  }}
                  className="appearance-none font-bold text-xs py-2 pl-3.5 pr-8 rounded-xl focus:outline-none cursor-pointer"
                >
                  {MONTHS.map((m, idx) => (
                    <option key={idx} value={idx}>{m.name} {m.year}</option>
                  ))}
                </select>
                <i style={{ color: '#DC2626' }} className="fa-solid fa-chevron-down absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] pointer-events-none"></i>
              </div>

              {!canReturnToPortal && logout && (
                <button
                  type="button"
                  onClick={() => logout()}
                  id="ess-btn-logout"
                  style={{
                    backgroundColor: '#FEF2F2',
                    color: '#DC2626',
                    border: '1px solid #FECACA'
                  }}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-extrabold hover:bg-red-100 active:scale-95 transition cursor-pointer shadow-2xs"
                  title="Logout"
                >
                  <i className="fa-solid fa-right-from-bracket text-xs"></i>
                  <span>Logout</span>
                </button>
              )}

            </div>
          </div>

          {/* Monthly Summary KPI Ribbon (Unified Segmented Bar with Drill-Down Filter) */}
          <div
            id="ess-kpi-grid"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', flexShrink: 0 }}
            className="shrink-0 rounded-2xl shadow-2xs grid grid-cols-5 divide-x divide-slate-100 overflow-hidden"
          >
            {[
              { key: 'P', label: 'Present', val: monthStats.p, textCls: 'text-emerald-600', activeBg: '#ECFDF5', barColor: '#059669' },
              { key: 'A', label: 'Absent', val: monthStats.a, textCls: 'text-rose-600', activeBg: '#FFF1F2', barColor: '#E11D48' },
              { key: 'HD', label: 'Half Day', val: monthStats.hd, textCls: 'text-amber-600', activeBg: '#FFFBEB', barColor: '#D97706' },
              { key: 'MP', label: 'MP', val: monthStats.mp, textCls: 'text-violet-600', activeBg: '#F5F3FF', barColor: '#7C3AED' },
              { key: 'LT', label: 'Late', val: monthStats.lt, textCls: 'text-orange-600', activeBg: '#FFF7ED', barColor: '#EA580C' }
            ].map((seg) => {
              const isActive = kpiFilter === seg.key;
              return (
                <button
                  key={seg.key}
                  type="button"
                  onClick={() => setKpiFilter((prev) => (prev === seg.key ? null : seg.key))}
                  style={{
                    backgroundColor: isActive ? seg.activeBg : 'transparent',
                    borderBottom: isActive ? `3px solid ${seg.barColor}` : '3px solid transparent'
                  }}
                  className="py-2.5 px-1.5 text-center transition cursor-pointer hover:bg-slate-50 focus:outline-none"
                  title={`Click to filter ${seg.label} days`}
                >
                  <div className={`text-lg sm:text-xl font-mono font-black leading-none tabular-nums ${seg.textCls}`}>
                    {seg.val}
                  </div>
                  <span style={{ color: isActive ? '#0F172A' : '#64748B' }} className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wide block mt-1">
                    {seg.label}
                  </span>
                </button>
              );
            })}
          </div>

          {kpiFilter && (
            <div className="shrink-0 flex items-center justify-between px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-xs">
              <span className="font-bold text-slate-700">
                Showing: <span className="text-red-600">{
                  kpiFilter === 'P' ? 'Present' : kpiFilter === 'A' ? 'Absent' : kpiFilter === 'HD' ? 'Half Day' : kpiFilter === 'MP' ? 'Missing Punch (MP)' : 'Late Marks'
                }</span> days
              </span>
              <button
                type="button"
                onClick={() => setKpiFilter(null)}
                className="font-extrabold text-red-600 hover:underline cursor-pointer"
              >
                Show All
              </button>
            </div>
          )}

          {/* TABLE VIEW */}
          {essDisplayMode === 'table' && (
            <div
              id="ess-container-table"
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #E2E8F0',
                borderTop: '3px solid #DC2626'
              }}
              className="rounded-2xl shadow-sm overflow-hidden flex flex-col"
            >
              {/* MOBILE OPTION 1: ULTRA-COMPACT SINGLE-LINE FIT (Zero Horizontal Scroll) */}
              <div className="block sm:hidden">
                <table className="w-full border-collapse table-fixed">
                  <thead
                    style={{
                      backgroundColor: '#FFF5F5',
                      borderBottom: '1px solid #FEE2E2',
                      color: '#64748B'
                    }}
                    className="text-[9.5px] font-extrabold uppercase"
                  >
                    <tr>
                      <th className="py-1.5 px-1.5 text-left" style={{ width: '19%' }}>Date</th>
                      <th className="py-1.5 px-1 text-left" style={{ width: '24%' }}>Status</th>
                      <th className="py-1.5 px-1 text-left" style={{ width: '35%' }}>In – Out</th>
                      <th className="py-1.5 px-1.5 text-right" style={{ width: '22%' }}>Hrs</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[11px]">
                    {ledgerRows
                      .filter((r) => {
                        if (!kpiFilter) return true;
                        const uSt = String(r.status || '').toUpperCase();
                        const isLeaveOrHoliday = /\b(PL|CL|SL|EL|L|LEAVE|HDL|H|HOLIDAY)\b/i.test(uSt);
                        if (kpiFilter === 'LT') return r.lateMin > 0 || /LT|LATE/.test(uSt);
                        if (isLeaveOrHoliday) return false;
                        if (kpiFilter === 'P') return /\b(P|PRESENT)\b/i.test(uSt);
                        if (kpiFilter === 'HD') return /\b(HD|HALF)\b/i.test(uSt);
                        if (kpiFilter === 'MP') return /\b(MP|MISSING)\b/i.test(uSt);
                        if (kpiFilter === 'A') {
                          if (/\b(P|PRESENT|HD|HALF|MP|MISSING|WO|SWO)\b/i.test(uSt)) return false;
                          return /\b(A|ABSENT|LOP)\b/i.test(uSt) || (!r.inTime && !r.outTime && uSt !== '-');
                        }
                        return true;
                      })
                      .map((r) => {
                        const uCode = String(r.status || '').toUpperCase();
                        let pillStyle = { background: '#F1F5F9', color: '#475569' };
                        let icon = '';
                        let shortCode = r.status || '—';
                        let hrsColor = '#0F172A';

                        if (/^MP\b|MISSING/.test(uCode)) {
                          pillStyle = { background: '#F5F3FF', color: '#7C3AED' };
                          icon = '!';
                          shortCode = 'MP';
                          hrsColor = '#94A3B8';
                        } else if (/LT|LATE/.test(uCode) || r.lateMin > 0) {
                          pillStyle = { background: '#FFF7ED', color: '#EA580C' };
                          icon = '⏰';
                          shortCode = 'LT';
                          hrsColor = '#EA580C';
                        } else if (/^HD\b|HALF/.test(uCode)) {
                          pillStyle = { background: '#FFFBEB', color: '#D97706' };
                          icon = '◐';
                          shortCode = 'HD';
                          hrsColor = '#D97706';
                        } else if (/^A\b|LOP|ABSENT/.test(uCode)) {
                          pillStyle = { background: '#FEF2F2', color: '#DC2626' };
                          icon = '✕';
                          shortCode = 'A';
                          hrsColor = '#94A3B8';
                        } else if (/^P\b|^EG\b|PRESENT/i.test(uCode)) {
                          pillStyle = { background: '#ECFDF5', color: '#059669' };
                          icon = '✓';
                          shortCode = 'P';
                        } else if (/^WO\b|SWO|SUN/.test(uCode)) {
                          pillStyle = { background: '#EEF2FF', color: '#4F46E5' };
                          shortCode = 'WO';
                          hrsColor = '#94A3B8';
                        } else if (/^PL\b|^CL\b|^SL\b|^EL\b|^L\b|^HDL\b|LEAVE|^H\b|HOLIDAY/.test(uCode)) {
                          pillStyle = { background: '#F3E8FF', color: '#7E22CE' };
                          shortCode = uCode.split(/[\s-]/)[0];
                          hrsColor = '#7E22CE';
                        }

                        const inTxt = r.inTime || '--:--';
                        const outTxt = r.outTime || '--:--';
                        const durTxt = r.duration
                          ? r.duration.replace(/^0?(\d+):(\d+)$/, (_, h, m) => `${h}h ${m}m`)
                          : (shortCode === 'A' ? '0h' : '--');

                        return (
                          <tr key={`m-${r.day}`} className={r.isSun ? 'bg-slate-50/60' : ''}>
                            <td className="py-1.5 px-1.5 font-bold text-slate-900 whitespace-nowrap truncate">
                              {MONTHS[selectedMonthIdx]?.short || 'Day'} {r.day}
                            </td>
                            <td className="py-1.5 px-1 whitespace-nowrap">
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-extrabold"
                                style={pillStyle}
                              >
                                {icon && <span>{icon}</span>}
                                <span>{shortCode}</span>
                              </span>
                            </td>
                            <td className={`py-1.5 px-1 font-mono text-[10px] whitespace-nowrap truncate ${r.inTime || r.outTime ? 'text-slate-800' : 'text-slate-400'}`}>
                              {inTxt}–{outTxt}
                            </td>
                            <td className="py-1.5 px-1.5 text-right font-bold whitespace-nowrap" style={{ color: hrsColor }}>
                              {durTxt}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>

              {/* DESKTOP FULL TABLE */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[700px]" id="ess-daily-ledger-table">
                  <thead
                    style={{
                      backgroundColor: '#FEF2F2',
                      borderBottom: '1px solid #FECACA',
                      color: '#991B1B'
                    }}
                    className="text-[10px] font-bold uppercase"
                  >
                    <tr>
                      <th className="px-3 py-2">Date &amp; Day</th>
                      <th className="px-3 py-2 text-left">Status</th>
                      <th className="px-2.5 py-2 text-center">In Time</th>
                      <th className="px-2.5 py-2 text-center">Out Time</th>
                      <th className="px-2.5 py-2 text-center">Duration</th>
                      <th className="px-2.5 py-2 text-center">Late / Early</th>
                    </tr>
                  </thead>
                  <tbody id="ess-daily-ledger-tbody" className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                    {ledgerRows
                      .filter((r) => {
                        if (!kpiFilter) return true;
                        const uSt = String(r.status || '').toUpperCase();
                        const isLeaveOrHoliday = /\b(PL|CL|SL|EL|L|LEAVE|HDL|H|HOLIDAY)\b/i.test(uSt);
                        if (kpiFilter === 'LT') return r.lateMin > 0 || /LT|LATE/.test(uSt);
                        if (isLeaveOrHoliday) return false;
                        if (kpiFilter === 'P') return /\b(P|PRESENT)\b/i.test(uSt);
                        if (kpiFilter === 'HD') return /\b(HD|HALF)\b/i.test(uSt);
                        if (kpiFilter === 'MP') return /\b(MP|MISSING)\b/i.test(uSt);
                        if (kpiFilter === 'A') {
                          if (/\b(P|PRESENT|HD|HALF|MP|MISSING|WO|SWO)\b/i.test(uSt)) return false;
                          return /\b(A|ABSENT|LOP)\b/i.test(uSt) || (!r.inTime && !r.outTime && uSt !== '-');
                        }
                        return true;
                      })
                      .map(r => {
                      let badgeCls = 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-300';
                      const uCode = String(r.status).toUpperCase();
                      if (/LT|LATE/.test(uCode) || r.lateMin > 0) {
                        badgeCls = 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
                      } else if (/^HD|HALF/.test(uCode)) {
                        badgeCls = 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
                      } else if (/^A\b|LOP/.test(uCode)) {
                        badgeCls = 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300';
                      } else if (/^P\b|^EG\b|PRESENT/i.test(uCode)) {
                        badgeCls = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
                      } else if (/^WO\b|SWO|SUN/.test(uCode)) {
                        badgeCls = 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300';
                      } else if (/^PL\b|^CL\b|^SL\b|^EL\b|^L\b|^HDL\b|LEAVE/.test(uCode)) {
                        badgeCls = 'bg-purple-100 text-purple-800';
                      } else if (/^H\b|HOLIDAY/.test(uCode)) {
                        badgeCls = 'bg-purple-100 text-purple-800';
                      }

                      const lateEarly = [];
                      if (r.lateMin > 0) {
                        lateEarly.push(
                          <span key="late" className="text-amber-600 dark:text-amber-400 font-bold font-mono">
                            +{r.lateMin}m Late
                          </span>
                        );
                      }
                      if (r.earlyMin > 0) {
                        lateEarly.push(
                          <span key="early" className="text-orange-600 dark:text-orange-400 font-bold font-mono">
                            -{r.earlyMin}m Early
                          </span>
                        );
                      }

                      const ledgerExplain = getLedgerStatusExplanation(r, rules);
                      const statusWord = /^MP\b|MISSING/.test(uCode)
                        ? 'Missing'
                        : /^HD\b|HALF/.test(uCode)
                          ? 'Half Day'
                          : /^WO\b|SWO|SUN/.test(uCode)
                            ? 'Week Off'
                            : /^H\b|HOLIDAY/.test(uCode)
                              ? 'Holiday'
                              : /^HDL\b|^PL\b|^CL\b|^SL\b|^EL\b|^L\b|LEAVE/.test(uCode)
                                ? 'Leave'
                                : /^A\b|LOP|ABSENT/.test(uCode)
                                  ? 'Absent'
                                  : /^P\b|PRESENT|^NJ\b|^FILD\b|^FLEX\b/.test(uCode)
                                    ? 'Present'
                                    : (ledgerExplain.shortLabel || '');

                      return (
                        <tr
                          key={r.day}
                          className={`hover:bg-slate-50 dark:hover:bg-white/[0.02] transition ${r.isSun ? 'bg-slate-50/60 dark:bg-white/[0.01]' : ''
                            }`}
                        >
                          <td className="px-3 py-1.5 font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            <span>{MONTHS[selectedMonthIdx]?.short || 'Day'} {r.day}</span>
                            <span className="ml-1 text-[10.5px] font-sans font-medium text-slate-400">
                              ({r.dayName})
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-left font-mono whitespace-nowrap" title={ledgerExplain.detail || undefined}>
                            <span className="inline-flex items-center gap-1.5">
                              <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${badgeCls}`}>
                                {r.status || '—'}
                              </span>
                              {statusWord && (
                                <span className="text-[11px] font-sans font-semibold text-slate-700 dark:text-slate-200">
                                  {statusWord}
                                </span>
                              )}
                            </span>
                          </td>
                          <td className={`px-2.5 py-1.5 text-center font-mono font-bold text-[11px] whitespace-nowrap ${r.inTime ? 'text-slate-900 dark:text-white' : 'text-slate-300 dark:text-slate-600'
                            }`}>
                            {r.inTime || '—'}
                          </td>
                          <td className={`px-2.5 py-1.5 text-center font-mono font-bold text-[11px] whitespace-nowrap ${r.outTime ? 'text-slate-900 dark:text-white' : 'text-slate-300 dark:text-slate-600'
                            }`}>
                            {r.outTime || '—'}
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {r.duration || '—'}
                          </td>
                          <td className="px-2.5 py-1.5 text-center text-[10px] whitespace-nowrap">
                            {lateEarly.length ? (
                              <div className="flex items-center justify-center gap-1.5">
                                {lateEarly}
                              </div>
                            ) : (
                              <span className="text-slate-300 dark:text-slate-600">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* VIEW 3: INLINE MY LEAVES VIEW (HONDA RED & WHITE THEME) */}
          {essDisplayMode === 'leaves' && (
            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #E2E8F0',
                borderTop: '4px solid #DC2626',
                boxShadow: '0 10px 30px -10px rgba(220, 38, 38, 0.12)'
              }}
              className="rounded-2xl overflow-hidden p-4 md:p-6 space-y-4 text-left"
            >
              <div
                style={{ borderBottom: '1px solid #F1F5F9' }}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5"
              >
                <div className="flex items-center gap-3">
                  <div
                    style={{
                      background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      color: '#FFFFFF',
                      boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                    }}
                    className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                  >
                    <i className="fa-solid fa-plane-departure text-base"></i>
                  </div>
                  <div>
                    <h3 style={{ color: '#0F172A' }} className="text-base font-extrabold tracking-tight">
                      My Leave Applications
                    </h3>
                    <p style={{ color: '#64748B' }} className="text-xs font-medium">
                      Total {employeeLeaves.length} application{employeeLeaves.length === 1 ? '' : 's'} recorded
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const todayStr = `${targetYear}-${String(selectedMonthIdx + 1).padStart(2, '0')}-${String(todayDayNum).padStart(2, '0')}`;
                    setLeaveForm({
                      leaveType: 'Casual Leave',
                      fromDate: todayStr,
                      toDate: todayStr,
                      durationType: 'FULL_DAY',
                      halfDaySession: 'FIRST_HALF',
                      reason: ''
                    });
                    setLeaveError('');
                    setLeaveSuccess('');
                    setIsLeaveModalOpen(true);
                  }}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.3)'
                  }}
                  className="px-4 py-2 rounded-xl active:scale-95 text-xs font-bold transition flex items-center gap-2 cursor-pointer self-start sm:self-auto"
                >
                  <i className="fa-solid fa-plus text-xs"></i>
                  <span>Apply for Leave</span>
                </button>
              </div>

              {employeeLeaves.length === 0 ? (
                <div className="py-12 text-center space-y-3">
                  <div
                    style={{
                      backgroundColor: '#FEF2F2',
                      border: '1px solid #FECACA',
                      color: '#DC2626'
                    }}
                    className="w-16 h-16 mx-auto rounded-2xl flex items-center justify-center text-2xl"
                  >
                    <i className="fa-solid fa-calendar-xmark"></i>
                  </div>
                  <div>
                    <h4 style={{ color: '#0F172A' }} className="text-sm font-bold">No Leave Applications Found</h4>
                    <p style={{ color: '#64748B' }} className="text-xs mt-0.5">You have not submitted any leave requests yet. Use the Apply for Leave button above to submit one.</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {employeeLeaves.map((lv) => {
                    const statusColors = {
                      PENDING: 'bg-amber-100 text-amber-800 border-amber-300',
                      APPROVED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
                      REJECTED: 'bg-rose-100 text-rose-800 border-rose-300'
                    };
                    const statusIcons = {
                      PENDING: 'fa-regular fa-clock',
                      APPROVED: 'fa-solid fa-circle-check',
                      REJECTED: 'fa-solid fa-circle-xmark'
                    };

                    return (
                      <div
                        key={lv.id}
                        style={{
                          backgroundColor: '#F8FAFC',
                          border: '1px solid #E2E8F0'
                        }}
                        className="p-4 rounded-2xl space-y-2.5 transition hover:shadow-2xs"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span
                              style={{
                                backgroundColor: '#FEF2F2',
                                color: '#B91C1C',
                                border: '1px solid #FECACA'
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold"
                            >
                              {lv.leave_type || 'Leave'}
                            </span>
                            <span style={{ color: '#0F172A' }} className="text-xs font-mono font-bold">
                              {lv.from_date} {lv.to_date && lv.to_date !== lv.from_date ? `→ ${lv.to_date}` : ''}
                            </span>
                            <span
                              style={{
                                backgroundColor: '#FFFFFF',
                                border: '1px solid #E2E8F0',
                                color: '#475569'
                              }}
                              className="text-[11px] font-mono px-2 py-0.5 rounded-md font-semibold"
                            >
                              {lv.duration_type === 'HALF_DAY' ? `0.5 Day (${lv.half_day_session === 'SECOND_HALF' ? '2nd Half' : '1st Half'})` : `${lv.total_days || lv.days_count || 1} Day(s)`}
                            </span>
                          </div>

                          <span className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border flex items-center gap-1.5 uppercase font-mono tracking-wide ${statusColors[lv.status] || statusColors.PENDING}`}>
                            <i className={`${statusIcons[lv.status] || statusIcons.PENDING} text-[10px]`}></i>
                            <span>{lv.status}</span>
                          </span>
                        </div>

                        {/* Reason */}
                        <p
                          style={{
                            backgroundColor: '#FFFFFF',
                            border: '1px solid #E2E8F0',
                            color: '#475569'
                          }}
                          className="text-xs p-2.5 rounded-xl"
                        >
                          <span style={{ color: '#0F172A' }} className="font-semibold mr-1">Reason:</span>
                          {lv.reason}
                        </p>

                        {/* Admin Remark if reviewed */}
                        {lv.admin_remark && (
                          <div className={`p-2.5 rounded-xl text-xs border ${lv.status === 'APPROVED' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
                            <span className="font-bold mr-1">Admin Remark:</span>
                            <span>{lv.admin_remark}</span>
                          </div>
                        )}

                        <div style={{ color: '#64748B' }} className="flex items-center justify-between text-[10.5px] font-mono pt-1">
                          <span>Applied on: {lv.created_at ? new Date(lv.created_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</span>
                          {lv.action_by && (
                            <span>Reviewed by: {lv.action_by}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================= MODAL: EMPLOYEE DIRECTORY (GOOGLE-STYLE AUTO-SEARCH) ================= */}
      {isDirectoryOpen && (
        <ModalPortal>
        <div
          id="ess-directory-modal"
          style={{ zIndex: 9999 }}
          className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsDirectoryOpen(false);
          }}
        >
          <div
            style={{ backgroundColor: '#FFFFFF', maxWidth: '520px', maxHeight: '90dvh' }}
            className="w-full rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col"
          >
            {/* Header */}
            <div
              style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
              className="px-5 py-3.5 flex items-center justify-between"
            >
              <div className="flex items-center gap-2.5">
                <i className="fa-solid fa-address-book text-base"></i>
                <div>
                  <h3 className="text-sm font-extrabold tracking-tight leading-none">
                    Employee Directory
                  </h3>
                  <p className="text-[11px] opacity-85 mt-0.5">
                    Search colleague by name, punch ID, branch or department
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsDirectoryOpen(false)}
                style={{ backgroundColor: 'rgba(255,255,255,0.2)', color: '#FFFFFF' }}
                className="w-7 h-7 rounded-lg flex items-center justify-center hover:opacity-90 cursor-pointer"
                title="Close directory"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            {/* Google-Style Search Bar */}
            <div className="p-4 border-b border-slate-100" style={{ backgroundColor: '#F8FAFC' }}>
              <div
                style={{ backgroundColor: '#FFFFFF' }}
                className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border-2 border-slate-200 focus-within:border-red-500 shadow-xs transition-colors"
              >
                <i className="fa-solid fa-magnifying-glass text-slate-400 text-sm"></i>
                <input
                  ref={directoryInputRef}
                  id="ess-directory-search-input"
                  type="text"
                  value={directoryQuery}
                  onChange={(e) => {
                    setDirectoryQuery(e.target.value);
                    setSelectedDirectoryEmp(null);
                    setHighlightedIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setIsDirectoryOpen(false);
                    } else if (e.key === 'ArrowDown' && directorySuggestions.length > 0) {
                      e.preventDefault();
                      setHighlightedIdx(prev => (prev + 1) % directorySuggestions.length);
                    } else if (e.key === 'ArrowUp' && directorySuggestions.length > 0) {
                      e.preventDefault();
                      setHighlightedIdx(prev => (prev - 1 + directorySuggestions.length) % directorySuggestions.length);
                    } else if (e.key === 'Enter' && directorySuggestions.length > 0 && !selectedDirectoryEmp) {
                      e.preventDefault();
                      handleSelectDirectoryEmp(directorySuggestions[highlightedIdx] || directorySuggestions[0]);
                    }
                  }}
                  placeholder="Type employee name to get phone number..."
                  style={{ color: '#0F172A', backgroundColor: 'transparent' }}
                  className="flex-1 text-sm font-medium outline-none placeholder:text-slate-400"
                />
                {directoryQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setDirectoryQuery('');
                      setSelectedDirectoryEmp(null);
                      setHighlightedIdx(0);
                      directoryInputRef.current?.focus();
                    }}
                    className="text-slate-400 hover:text-slate-700 px-1 cursor-pointer"
                    title="Clear search"
                  >
                    <i className="fa-solid fa-circle-xmark text-sm"></i>
                  </button>
                )}
              </div>
            </div>

            {/* Body: Selected Employee Contact Card OR Live Auto-Search Suggestions */}
            <div className="max-h-96 overflow-y-auto">
              {selectedDirectoryEmp ? (
                <div className="p-5 space-y-4">
                  <div className="flex items-center gap-3.5">
                    <div
                      style={{ backgroundColor: '#FEE2E2', color: '#DC2626' }}
                      className="w-12 h-12 rounded-full font-black text-base flex items-center justify-center shrink-0 border border-red-200"
                    >
                      {selectedDirectoryEmp.name
                        .split(' ')
                        .map(n => n[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 style={{ color: '#0F172A' }} className="text-base font-extrabold truncate">
                          {selectedDirectoryEmp.name}
                        </h4>
                        {selectedDirectoryEmp.punch && (
                          <span
                            style={{ backgroundColor: '#F1F5F9', color: '#475569' }}
                            className="px-2 py-0.5 rounded text-[11px] font-mono font-bold"
                          >
                            #{selectedDirectoryEmp.punch}
                          </span>
                        )}
                      </div>
                      <p style={{ color: '#64748B' }} className="text-xs mt-0.5 truncate">
                        {[selectedDirectoryEmp.desig, selectedDirectoryEmp.dept, selectedDirectoryEmp.loc]
                          .filter(Boolean)
                          .join(' • ') || 'Staff Member'}
                      </p>
                    </div>
                  </div>

                  {/* Highlighted Phone Number Display */}
                  <div
                    style={{ backgroundColor: '#F8FAFC' }}
                    className="p-4 rounded-xl border border-slate-200 flex items-center justify-between gap-3"
                  >
                    <div>
                      <span style={{ color: '#64748B' }} className="text-[10px] font-bold uppercase tracking-wider block">
                        Mobile Number
                      </span>
                      <span
                        id="ess-directory-selected-phone"
                        style={{ color: selectedDirectoryEmp.phone ? '#0F172A' : '#94A3B8' }}
                        className="text-xl font-mono font-black tracking-wide"
                      >
                        {selectedDirectoryEmp.phone || 'Not Available'}
                      </span>
                    </div>
                    {selectedDirectoryEmp.phone && (
                      <button
                        type="button"
                        onClick={() => handleCopyPhone(selectedDirectoryEmp.phone)}
                        style={{
                          backgroundColor: copiedPhone ? '#DCFCE7' : '#FFFFFF',
                          color: copiedPhone ? '#15803D' : '#334155'
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-2xs"
                      >
                        <i className={`fa-solid ${copiedPhone ? 'fa-check' : 'fa-copy'}`}></i>
                        <span>{copiedPhone ? 'Copied' : 'Copy'}</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDirectoryEmp(null);
                      setDirectoryQuery('');
                      directoryInputRef.current?.focus();
                    }}
                    style={{ color: '#DC2626', backgroundColor: '#FEF2F2' }}
                    className="w-full py-2 rounded-xl text-xs font-bold hover:opacity-90 cursor-pointer"
                  >
                    Search another employee
                  </button>
                </div>
              ) : directoryLoading && directorySuggestions.length <= 1 ? (
                <div className="p-8 text-center">
                  <i className="fa-solid fa-spinner fa-spin text-xl text-rose-500 mb-2"></i>
                  <p style={{ color: '#0F172A' }} className="text-sm font-bold">
                    Loading employee directory...
                  </p>
                </div>
              ) : directorySuggestions.length === 0 ? (
                <div className="p-8 text-center">
                  <i className="fa-solid fa-user-slash text-2xl text-slate-300 mb-2"></i>
                  <p style={{ color: '#0F172A' }} className="text-sm font-bold">
                    No matching employee found
                  </p>
                  <p style={{ color: '#64748B' }} className="text-xs mt-0.5">
                    Try searching with another name, punch ID, or branch.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  <div className="px-4 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/70">
                    {directoryQuery.trim() ? `Suggestions (${directorySuggestions.length})` : 'Quick Directory'}
                  </div>
                  {directorySuggestions.map((emp, idx) => {
                    const isActive = idx === highlightedIdx;
                    return (
                      <button
                        key={emp.key}
                        type="button"
                        onClick={() => handleSelectDirectoryEmp(emp)}
                        onMouseEnter={() => setHighlightedIdx(idx)}
                        style={{
                          backgroundColor: isActive ? '#FEF2F2' : '#FFFFFF'
                        }}
                        className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            style={{
                              backgroundColor: isActive ? '#DC2626' : '#F1F5F9',
                              color: isActive ? '#FFFFFF' : '#334155'
                            }}
                            className="w-8 h-8 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0"
                          >
                            {emp.name
                              .split(' ')
                              .map(n => n[0])
                              .join('')
                              .slice(0, 2)
                              .toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div style={{ color: '#0F172A' }} className="text-sm font-bold truncate">
                              {emp.name}
                            </div>
                            <div style={{ color: '#64748B' }} className="text-[11px] truncate">
                              {[emp.punch ? `#${emp.punch}` : '', emp.desig, emp.loc].filter(Boolean).join(' • ')}
                            </div>
                          </div>
                        </div>
                        <span
                          style={{ color: emp.phone ? '#DC2626' : '#94A3B8' }}
                          className="text-xs font-mono font-bold shrink-0"
                        >
                          {emp.phone || 'No Phone'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* ================= MODAL: APPLY FOR LEAVE (HONDA RED & WHITE THEME) ================= */}
      {isLeaveModalOpen && (
        <ModalPortal>
        <div
          style={{ zIndex: 9999 }}
          className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm animate-fade-in"
        >
          <div
            style={{
              colorScheme: 'light',
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderTop: '4px solid #DC2626',
              boxShadow: '0 25px 60px -15px rgba(220, 38, 38, 0.22), 0 10px 30px -10px rgba(15, 23, 42, 0.15)',
              color: '#0F172A',
              maxHeight: '90dvh'
            }}
            className="rounded-3xl max-w-lg w-full overflow-hidden flex flex-col animate-scale-up"
          >
            {/* Modal Header */}
            <div
              style={{
                background: 'linear-gradient(135deg, #FEF2F2 0%, #FFF5F5 50%, #FFFFFF 100%)',
                borderBottom: '1px solid #FEE2E2'
              }}
              className="px-6 py-4 flex items-center justify-between"
            >
              <div className="flex items-center gap-3">
                <div
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.3)'
                  }}
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                >
                  <i className="fa-solid fa-plane-departure text-base"></i>
                </div>
                <div>
                  <h3 style={{ color: '#0F172A' }} className="text-base font-extrabold tracking-tight flex items-center gap-2">
                    <span>Apply for Leave</span>
                    <span
                      style={{
                        backgroundColor: '#FEE2E2',
                        color: '#B91C1C',
                        border: '1px solid #FECACA'
                      }}
                      className="text-[10px] font-mono px-2 py-0.5 rounded-full font-bold"
                    >
                      #{currentEmp.punc || currentEmp.sl}
                    </span>
                  </h3>
                  <p style={{ color: '#64748B' }} className="text-xs font-medium">
                    {currentEmp.name} &bull; {currentEmp.loc || 'Dealership'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsLeaveModalOpen(false)}
                style={{
                  backgroundColor: '#FEF2F2',
                  color: '#DC2626',
                  border: '1px solid #FEE2E2'
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer hover:opacity-80"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            {/* Modal Body / Form */}
            <form onSubmit={handleLeaveSubmit} style={{ backgroundColor: '#FFFFFF' }} className="p-6 overflow-y-auto custom-scrollbar space-y-4 text-left">
              {/* Error / Success Feedback */}
              {leaveError && (
                <div
                  style={{
                    backgroundColor: '#FEF2F2',
                    border: '1px solid #FECACA',
                    color: '#B91C1C'
                  }}
                  className="p-3 rounded-xl text-xs flex items-center gap-2 font-medium"
                >
                  <i className="fa-solid fa-circle-exclamation text-sm shrink-0"></i>
                  <span>{leaveError}</span>
                </div>
              )}
              {leaveSuccess && (
                <div
                  style={{
                    backgroundColor: '#ECFDF5',
                    border: '1px solid #A7F3D0',
                    color: '#047857'
                  }}
                  className="p-3 rounded-xl text-xs flex items-center gap-2 font-medium"
                >
                  <i className="fa-solid fa-circle-check text-sm shrink-0"></i>
                  <span>{leaveSuccess}</span>
                </div>
              )}

              {/* Leave Type Selector */}
              <div>
                <label style={{ color: '#334155' }} className="block text-xs font-bold mb-1.5 uppercase tracking-wider font-mono">
                  Leave Type <span style={{ color: '#DC2626' }}>*</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'Casual Leave', label: 'Casual Leave', code: 'CL' },
                    { id: 'Paid Leave', label: 'Privilege Leave', code: 'PL' },
                    { id: 'Sick Leave', label: 'Sick Leave', code: 'SL' },
                    { id: 'Emergency Leave', label: 'Emergency Leave', code: 'EL' },
                    { id: 'Other', label: 'Other', code: 'L' }
                  ].map(t => {
                    const isSelected = leaveForm.leaveType === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setLeaveForm(prev => ({ ...prev, leaveType: t.id }))}
                        style={isSelected ? {
                          backgroundColor: '#FEF2F2',
                          border: '1.5px solid #DC2626',
                          color: '#B91C1C'
                        } : {
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                          color: '#334155'
                        }}
                        className={`p-2.5 rounded-xl text-xs flex items-center justify-between transition cursor-pointer ${isSelected ? 'font-bold shadow-2xs' : 'font-semibold'}`}
                      >
                        <span>{t.label}</span>
                        <span className="text-[10px] font-mono opacity-80">({t.code})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Duration: Full Day / Half Day */}
              <div>
                <label style={{ color: '#334155' }} className="block text-xs font-bold mb-1.5 uppercase tracking-wider font-mono">
                  Duration <span style={{ color: '#DC2626' }}>*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setLeaveForm(prev => ({ ...prev, durationType: 'FULL_DAY' }))}
                    style={leaveForm.durationType === 'FULL_DAY' ? {
                      background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      color: '#FFFFFF',
                      border: '1px solid #DC2626',
                      boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                    } : {
                      backgroundColor: '#FFFFFF',
                      color: '#334155',
                      border: '1px solid #E2E8F0'
                    }}
                    className="p-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <i className="fa-solid fa-sun text-xs"></i>
                    <span>Full Day (1.0)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLeaveForm(prev => ({
                      ...prev,
                      durationType: 'HALF_DAY',
                      toDate: prev.fromDate || prev.toDate
                    }))}
                    style={leaveForm.durationType === 'HALF_DAY' ? {
                      background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      color: '#FFFFFF',
                      border: '1px solid #DC2626',
                      boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                    } : {
                      backgroundColor: '#FFFFFF',
                      color: '#334155',
                      border: '1px solid #E2E8F0'
                    }}
                    className="p-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <i className="fa-solid fa-cloud-sun text-xs"></i>
                    <span>Half Day (0.5)</span>
                  </button>
                </div>
              </div>

              {/* Half Day Session Selector (Only if Half Day) */}
              {leaveForm.durationType === 'HALF_DAY' && (
                <div
                  style={{
                    backgroundColor: '#FEF2F2',
                    border: '1px solid #FECACA'
                  }}
                  className="p-3 rounded-2xl"
                >
                  <label style={{ color: '#991B1B' }} className="block text-xs font-bold mb-1.5">
                    Select Half Day Session:
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setLeaveForm(prev => ({ ...prev, halfDaySession: 'FIRST_HALF' }))}
                      style={leaveForm.halfDaySession === 'FIRST_HALF' ? {
                        backgroundColor: '#DC2626',
                        color: '#FFFFFF',
                        border: '1px solid #DC2626'
                      } : {
                        backgroundColor: '#FFFFFF',
                        color: '#991B1B',
                        border: '1px solid #FECACA'
                      }}
                      className="p-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-regular fa-clock text-[11px]"></i>
                      <span>First Half</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeaveForm(prev => ({ ...prev, halfDaySession: 'SECOND_HALF' }))}
                      style={leaveForm.halfDaySession === 'SECOND_HALF' ? {
                        backgroundColor: '#DC2626',
                        color: '#FFFFFF',
                        border: '1px solid #DC2626'
                      } : {
                        backgroundColor: '#FFFFFF',
                        color: '#991B1B',
                        border: '1px solid #FECACA'
                      }}
                      className="p-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-regular fa-clock text-[11px]"></i>
                      <span>Second Half</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Date Pickers */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label style={{ color: '#334155' }} className="block text-xs font-bold mb-1.5 uppercase tracking-wider font-mono">
                    From Date <span style={{ color: '#DC2626' }}>*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={leaveForm.fromDate}
                    onChange={(e) => {
                      const newFrom = e.target.value;
                      setLeaveForm(prev => ({
                        ...prev,
                        fromDate: newFrom,
                        toDate: (prev.durationType === 'HALF_DAY' || !prev.toDate || prev.toDate < newFrom)
                          ? newFrom
                          : prev.toDate
                      }));
                    }}
                    style={{
                      backgroundColor: '#F8FAFC',
                      border: '1.5px solid #E2E8F0',
                      color: '#0F172A'
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl text-xs font-mono focus:outline-none"
                  />
                </div>

                {leaveForm.durationType === 'FULL_DAY' ? (
                  <div>
                    <label style={{ color: '#334155' }} className="block text-xs font-bold mb-1.5 uppercase tracking-wider font-mono">
                      To Date <span style={{ color: '#DC2626' }}>*</span>
                    </label>
                    <input
                      type="date"
                      required
                      min={leaveForm.fromDate}
                      value={leaveForm.toDate}
                      onChange={(e) => setLeaveForm(prev => ({ ...prev, toDate: e.target.value }))}
                      style={{
                        backgroundColor: '#F8FAFC',
                        border: '1.5px solid #E2E8F0',
                        color: '#0F172A'
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl text-xs font-mono focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label style={{ color: '#334155' }} className="block text-xs font-bold mb-1.5 uppercase tracking-wider font-mono">
                      To Date (Single Day)
                    </label>
                    <input
                      type="text"
                      disabled
                      value={leaveForm.fromDate || 'Same Day'}
                      style={{
                        backgroundColor: '#F1F5F9',
                        border: '1px solid #E2E8F0',
                        color: '#64748B'
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl text-xs font-mono cursor-not-allowed"
                    />
                  </div>
                )}
              </div>

              {/* Reason for Leave */}
              <div>
                <label style={{ color: '#334155' }} className="block text-xs font-bold mb-1.5 uppercase tracking-wider font-mono">
                  Reason for Leave <span style={{ color: '#DC2626' }}>*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={leaveForm.reason}
                  onChange={(e) => setLeaveForm(prev => ({ ...prev, reason: e.target.value }))}
                  placeholder="Please state the genuine reason for your leave request (e.g. medical checkup, personal emergency, family function)..."
                  style={{
                    backgroundColor: '#F8FAFC',
                    border: '1.5px solid #E2E8F0',
                    color: '#0F172A'
                  }}
                  className="w-full p-3 rounded-xl text-xs focus:outline-none"
                ></textarea>
                <p style={{ color: '#94A3B8' }} className="text-[10px] text-right mt-0.5">Required for admin verification</p>
              </div>

              {/* Submission Buttons */}
              <div
                style={{ borderTop: '1px solid #F1F5F9' }}
                className="pt-3 flex items-center justify-end gap-2.5"
              >
                <button
                  type="button"
                  onClick={() => setIsLeaveModalOpen(false)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    color: '#475569'
                  }}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer hover:opacity-80"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={leaveSubmitting}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 50%, #B91C1C 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 8px 20px -4px rgba(220, 38, 38, 0.4)'
                  }}
                  className="px-5 py-2.5 rounded-xl active:scale-95 text-xs font-extrabold tracking-wide transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {leaveSubmitting ? (
                    <>
                      <i className="fa-solid fa-circle-notch fa-spin text-xs"></i>
                      <span>Submitting...</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-paper-plane text-xs"></i>
                      <span>Submit Leave Request</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}
      {/* ================= NOTIFICATION HISTORY MODAL ================= */}
      {isNotifModalOpen && (
        <ModalPortal>
        <div
          id="ess-notif-history-modal"
          style={{ zIndex: 9999 }}
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setIsNotifModalOpen(false)}
        >
          <div
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', maxHeight: '88dvh' }}
            className="w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderBottom: '1px solid #F1F5F9',
                borderTop: '4px solid #DC2626'
              }}
              className="px-6 py-4 flex items-center justify-between gap-3 shrink-0"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                >
                  <i className="fa-regular fa-bell text-base"></i>
                </div>
                <div className="min-w-0">
                  <h3 style={{ color: '#0F172A' }} className="text-base font-black tracking-tight truncate">
                    Notification History
                  </h3>
                  <p style={{ color: '#64748B' }} className="text-xs font-medium truncate">
                    {currentEmp?.name || currentUser?.name || 'Employee'} &bull; Punch, Attendance &amp; Alert Updates
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => loadNotificationHistory({ silent: false })}
                  disabled={notifLoading}
                  style={{ backgroundColor: '#F8FAFC', color: '#475569', border: '1px solid #E2E8F0' }}
                  className="w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer hover:bg-slate-100 disabled:opacity-50"
                  title="Refresh Notification History"
                >
                  <i className={`fa-solid fa-rotate text-xs ${notifLoading ? 'fa-spin' : ''}`}></i>
                </button>
                <button
                  type="button"
                  id="ess-notif-close-btn"
                  onClick={() => setIsNotifModalOpen(false)}
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FEE2E2' }}
                  className="w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer hover:opacity-80"
                  title="Close"
                >
                  <i className="fa-solid fa-xmark text-sm"></i>
                </button>
              </div>
            </div>

            {/* Channel Filter Pills */}
            <div
              style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}
              className="px-6 py-2.5 flex items-center justify-between gap-2 shrink-0 flex-wrap"
            >
              <div className="flex items-center gap-1.5">
                {[
                  { key: 'all', label: 'All', count: notifHistory.length },
                  { key: 'push', label: 'App Push', count: notifHistory.filter(i => i.channel === 'push').length },
                  { key: 'whatsapp', label: 'WhatsApp', count: notifHistory.filter(i => i.channel === 'whatsapp').length }
                ].map((tab) => {
                  const active = notifFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setNotifFilter(tab.key)}
                      style={active ? {
                        backgroundColor: '#DC2626',
                        color: '#FFFFFF',
                        border: '1px solid #DC2626'
                      } : {
                        backgroundColor: '#FFFFFF',
                        color: '#475569',
                        border: '1px solid #E2E8F0'
                      }}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center gap-1.5"
                    >
                      <span>{tab.label}</span>
                      <span
                        className="px-1.5 py-0.2 rounded-full text-[10px] font-mono"
                        style={active ? { backgroundColor: 'rgba(255,255,255,0.22)', color: '#FFFFFF' } : { backgroundColor: '#F1F5F9', color: '#64748B' }}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scrollable Notification List */}
            <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-slate-100 bg-white">
              {notifLoading && notifHistory.length === 0 ? (
                <div className="py-12 px-6 text-center space-y-2.5">
                  <i className="fa-solid fa-circle-notch fa-spin text-2xl text-red-600"></i>
                  <p className="text-xs font-semibold text-slate-500">Loading your notification history...</p>
                </div>
              ) : notifError && notifHistory.length === 0 ? (
                <div className="py-10 px-6 text-center space-y-3">
                  <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
                    <i className="fa-solid fa-triangle-exclamation text-sm"></i>
                  </div>
                  <p className="text-xs font-semibold text-rose-700">{notifError}</p>
                  <button
                    type="button"
                    onClick={() => loadNotificationHistory({ silent: false })}
                    className="px-4 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer hover:bg-red-700"
                  >
                    Retry
                  </button>
                </div>
              ) : filteredNotifications.length === 0 ? (
                <div id="ess-notif-empty-state" className="py-12 px-6 text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                    <i className="fa-regular fa-bell-slash text-lg"></i>
                  </div>
                  <p className="text-sm font-extrabold text-slate-800">No notifications yet</p>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                    Biometric punch alerts, attendance notices, and management announcements sent to you will appear here.
                  </p>
                </div>
              ) : (
                (() => {
                  const seenKeys = new Set();
                  const deduped = [];
                  for (const item of filteredNotifications) {
                    const dt = item.createdAt ? new Date(item.createdAt) : null;
                    const dayKey = (dt && !isNaN(dt.getTime()))
                      ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(dt)
                      : 'unknown';
                    const cleanTitle = String(item.title || '').trim();
                    const cleanBodyRaw = String(item.body || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
                    const combinedCheck = `${cleanTitle} ${cleanBodyRaw}`.toLowerCase();
                    if (
                      combinedCheck.includes('late streak') ||
                      combinedCheck.includes('late arrival streak') ||
                      combinedCheck.includes('late arrivals this month') ||
                      combinedCheck.includes('late marks this month')
                    ) {
                      continue;
                    }
                    const sig = `${dayKey}|${item.channel || ''}|${cleanTitle}|${cleanBodyRaw}`;
                    if (seenKeys.has(sig)) continue;
                    seenKeys.add(sig);
                    deduped.push({ item, dt, dayKey, cleanTitle, cleanBodyRaw });
                  }

                  const groups = [];
                  const groupMap = new Map();
                  for (const entry of deduped) {
                    const dayLabel = (entry.dt && !isNaN(entry.dt.getTime()))
                      ? new Intl.DateTimeFormat('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric'
                      }).format(entry.dt)
                      : 'Recent';
                    if (!groupMap.has(entry.dayKey)) {
                      const g = { dayKey: entry.dayKey, dayLabel, items: [] };
                      groupMap.set(entry.dayKey, g);
                      groups.push(g);
                    }
                    groupMap.get(entry.dayKey).items.push(entry);
                  }

                  return (
                    <div className="p-3 space-y-3 bg-slate-50/50">
                      {groups.map((grp) => (
                        <div key={grp.dayKey}>
                          <div className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider px-1 mb-1">
                            {grp.dayLabel}
                          </div>
                          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 shadow-2xs">
                            {grp.items.map(({ item, dt, cleanTitle, cleanBodyRaw }) => {
                              const isWa = item.channel === 'whatsapp';
                              const combinedLower = `${cleanTitle} ${cleanBodyRaw}`.toLowerCase();

                              let pillLabel = 'ALERT';
                              let pillStyle = { bg: '#F1F5F9', color: '#475569' };
                              let shortLabel = cleanTitle || 'Attendance Update';
                              if (/punch out|punch_out/.test(combinedLower)) {
                                pillLabel = 'OUT';
                                pillStyle = { bg: '#EFF6FF', color: '#2563EB' };
                                const statusMatch = cleanBodyRaw.match(/marked as ([^.(]+(?:\([^)]+\))?)/i);
                                shortLabel = statusMatch ? `Punch OUT · ${statusMatch[1].trim()}` : 'Punch OUT Successful';
                              } else if (/attendance marked|punch in|punch_in/.test(combinedLower)) {
                                pillLabel = 'IN';
                                pillStyle = { bg: '#ECFDF5', color: '#059669' };
                                shortLabel = 'Punch IN recorded';
                              } else if (/late/.test(combinedLower)) {
                                pillLabel = 'LATE';
                                pillStyle = { bg: '#FFFBEB', color: '#D97706' };
                                shortLabel = cleanTitle || 'Late Arrival';
                              } else if (/early/.test(combinedLower)) {
                                pillLabel = 'EARLY';
                                pillStyle = { bg: '#FFF7ED', color: '#EA580C' };
                                shortLabel = cleanTitle || 'Early Logout';
                              } else if (/half day|\bhd\b/.test(combinedLower)) {
                                pillLabel = 'HD';
                                pillStyle = { bg: '#FEF3C7', color: '#B45309' };
                                shortLabel = 'Half Day (HD)';
                              } else if (/missing punch|\bmp\b/.test(combinedLower)) {
                                pillLabel = 'MP';
                                pillStyle = { bg: '#F0F9FF', color: '#0284C7' };
                                shortLabel = 'Missing Punch (MP)';
                              } else if (/absent/.test(combinedLower)) {
                                pillLabel = 'ABSENT';
                                pillStyle = { bg: '#FFF1F2', color: '#E11D48' };
                                shortLabel = 'Marked Absent (A)';
                              }

                              const shortTime = (dt && !isNaN(dt.getTime()))
                                ? new Intl.DateTimeFormat('en-IN', {
                                  timeZone: 'Asia/Kolkata',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                  hour12: true
                                }).format(dt).replace(/\s*(am|pm)$/i, (m, p) => p.toLowerCase()[0])
                                : '';

                              const isOpen = expandedNotifId === item.id;
                              const detailText = cleanBodyRaw
                                .replace(/^(?:good\s+(?:morning|afternoon|evening)|hi|hello|dear)\s+[^,]+,\s*/i, '')
                                .trim();

                              return (
                                <div key={item.id} className={item.isUnread ? 'bg-red-50/30' : 'bg-white'}>
                                  <button
                                    type="button"
                                    onClick={() => setExpandedNotifId((prev) => (prev === item.id ? null : item.id))}
                                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-50 transition-colors"
                                  >
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                      <span
                                        style={{ backgroundColor: pillStyle.bg, color: pillStyle.color }}
                                        className="px-1.5 py-0.5 rounded text-[9.5px] font-extrabold uppercase tracking-wide shrink-0"
                                      >
                                        {pillLabel}
                                      </span>
                                      <span className="text-[11.5px] font-bold text-slate-800 truncate">
                                        {shortLabel}
                                      </span>
                                    </div>

                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {isWa && <i className="fa-brands fa-whatsapp text-[10px] text-emerald-600" title="WhatsApp"></i>}
                                      <span className="text-[10px] font-mono text-slate-400 whitespace-nowrap">
                                        {shortTime}
                                      </span>
                                      <i className={`fa-solid fa-chevron-down text-[9px] transition-transform ${isOpen ? 'rotate-180 text-red-600' : 'text-slate-400'}`}></i>
                                    </div>
                                  </button>

                                  {isOpen && (
                                    <div className="px-3 pb-2.5 pt-0.5 text-[11px] text-slate-600 leading-relaxed bg-rose-50/30 border-t border-slate-100">
                                      {detailText || cleanTitle}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      <RemoteLoginSheet
        isOpen={isRemoteSheetOpen}
        onClose={() => setIsRemoteSheetOpen(false)}
        orgKey={currentOrgKey || currentUser?.orgKey || 'yashhonda'}
        allowedLocations={myGeofence.allowedLocations}
        action={myGeofence.todayHasIn && !myGeofence.todayHasOut ? 'logout' : 'login'}
        onSuccess={(res) => {
          toast(res?.message || 'Remote punch recorded [GEO].', 'success');
          loadMyGeofence();
          if (reloadFromCloud) reloadFromCloud();
        }}
      />

    </div>
  );
}
