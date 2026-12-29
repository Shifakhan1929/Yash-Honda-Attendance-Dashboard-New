// Sub-tab 3: Attendance Policies & Rules Engine
// Exact UI & interaction replication matching dashboard-v1.html verbatim
// Includes:
// - Couture Analog Clock Model & Time Picker Modal (clockPickerModal) with 60-tick dial & baton/needle hands
// - Interactive Collapsible Accordion Policy Cards with summaries, badges, and expand/collapse
// - Department-Specific Shift Overrides with add/remove chip list
// - Working Hours Spectrum Visualizer Bar
// - Reactive Biometric Punch Simulator (Client-side Sandbox - zero DB writes)
// - Top actions: Save & Apply Live, Reset Defaults, Floating recalculation banner

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useRules } from '../../context/RulesContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { DEFAULT_ATTENDANCE_RULES } from '../../utils/constants';
import { resolveDurationThresholdsMin, applyThresholdGrace } from '../../utils/attendanceCalculations';
import DurationHmInput, { formatDurationHm } from '../common/DurationHmInput';
import ModalPortal from '../common/ModalPortal';
import YesNoPill from '../common/YesNoPill';

export default function RulesTab() {
  const { rules, saveRules, rulesSaving } = useRules();
  const { currentUser, hasRbacPermission } = useAuth();
  const { toast } = useModal();
  const { activeDepartments, allRosterEmployees, currentOrgKey, currentOrgConfig, shifts, reloadShifts, reloadFromCloud } = useOrgStore();

  const userRole = currentUser?.role || 'Admin';
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);
  const canEditRules = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'rules_edit') : true);

  // Form state for rules
  const [form, setForm] = useState(() => ({
    ...DEFAULT_ATTENDANCE_RULES,
    ...rules,
    departmentShifts: { ...(DEFAULT_ATTENDANCE_RULES.departmentShifts || {}), ...(rules?.departmentShifts || {}) },
    shiftHourThresholds: { ...(DEFAULT_ATTENDANCE_RULES.shiftHourThresholds || {}), ...(rules?.shiftHourThresholds || {}) }
  }));

  // Sync when external rules change
  useEffect(() => {
    if (rules) {
      setForm(prev => ({
        ...prev,
        ...rules,
        departmentShifts: { ...(prev.departmentShifts || {}), ...(rules.departmentShifts || {}) },
        shiftHourThresholds: { ...(rules.shiftHourThresholds || {}) }
      }));
    }
  }, [rules]);

  // Floating banner visibility
  const [showAppliedBanner, setShowAppliedBanner] = useState(false);

  // Accordion open/collapsed state (Starts collapsed matching reference dashboard-v1)
  const [openAccordions, setOpenAccordions] = useState({
    0: false,
    1: false,
    2: false,
    4: false,
    5: false,
    6: false,
    8: false
  });

  const toggleAccordion = (num) => {
    setOpenAccordions(prev => ({ ...prev, [num]: !prev[num] }));
  };

  const allExpanded = useMemo(() => {
    return Object.values(openAccordions).every(Boolean);
  }, [openAccordions]);

  const toggleAllAccordions = () => {
    const nextState = !allExpanded;
    setOpenAccordions({
      0: nextState,
      1: nextState,
      2: nextState,
      4: nextState,
      5: nextState,
      6: nextState,
      8: nextState
    });
  };

  // Live Stats for Card 5 and Card 6
  const qualifyingNewJoinersCount = useMemo(() => {
    if (!allRosterEmployees || allRosterEmployees.length === 0) return 0;
    const windowDays = Number(form.newJoinerDays || 60);
    const now = new Date();
    return allRosterEmployees.filter(emp => {
      if (!emp.doj) return false;
      const dojDate = new Date(emp.doj);
      if (isNaN(dojDate.getTime())) return false;
      const diffDays = (now - dojDate) / (1000 * 60 * 60 * 24);
      return diffDays >= 0 && diffDays <= windowDays;
    }).length;
  }, [allRosterEmployees, form.newJoinerDays]);

  const { benefitedStaffCount, recoveredDaysCount } = useMemo(() => {
    if (!form.enableAbsentToWo || !allRosterEmployees) return { benefitedStaffCount: 0, recoveredDaysCount: 0 };
    let staffCount = 0;
    let daysCount = 0;
    allRosterEmployees.forEach(emp => {
      const aCount = emp.attendanceSummary?.absentCount || 0;
      if (aCount > 0 && aCount <= (form.absentToWoCount || 4)) {
        staffCount++;
        daysCount += aCount;
      }
    });
    return { benefitedStaffCount: staffCount, recoveredDaysCount: daysCount };
  }, [allRosterEmployees, form.enableAbsentToWo, form.absentToWoCount]);

  // -------------------------------------------------------------
  // COUTURE ANALOG CLOCK MODEL & TIME PICKER MODAL STATE
  // -------------------------------------------------------------
  const [clockModalOpen, setClockModalOpen] = useState(false);
  const [clockTargetField, setClockTargetField] = useState('shiftStartTime');
  const [clockModalTitle, setClockModalTitle] = useState('Standard Shift Start');
  const [clockHour, setClockHour] = useState(9);
  const [clockMinute, setClockMinute] = useState(30);
  const [clockPeriod, setClockPeriod] = useState('AM');
  const [clockMode, setClockMode] = useState('hour'); // 'hour' | 'minute'
  const clockDialRef = useRef(null);
  const isDraggingClockRef = useRef(false);

  // Time conversion helpers
  function timeToMins(tStr) {
    if (!tStr || !tStr.includes(':')) return 0;
    const parts = tStr.split(':');
    return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
  }

  function formatTime12(tStr) {
    if (!tStr || !tStr.includes(':')) return '09:30 AM';
    const parts = tStr.split(':');
    let h24 = parseInt(parts[0], 10) || 0;
    const m = parseInt(parts[1], 10) || 0;
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    let h12 = h24 % 12;
    if (h12 === 0) h12 = 12;
    return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function calculateGraceTime(baseTime24, deltaMins) {
    if (!baseTime24 || !baseTime24.includes(':')) return '';
    const parts = baseTime24.split(':');
    let totalM = (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0) + deltaMins;
    if (totalM < 0) totalM += 1440;
    totalM = totalM % 1440;
    const h = Math.floor(totalM / 60);
    const m = totalM % 60;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const dispH = h % 12 === 0 ? 12 : h % 12;
    return `${String(dispH).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  // Open Clock Picker Modal
  const openClockPickerModal = (fieldId, title) => {
    setClockTargetField(fieldId);
    setClockModalTitle(title || 'Set Time');

    let currentVal = '09:30';
    if (fieldId === 'shiftStartTime') currentVal = form.shiftStartTime || '09:30';
    else if (fieldId === 'shiftEndTime') currentVal = form.shiftEndTime || '18:30';
    else if (fieldId === 'simInTime') currentVal = simInTime || '09:34';
    else if (fieldId === 'simOutTime') currentVal = simOutTime || '18:30';

    const parts = (currentVal || '09:30').split(':');
    let h = parseInt(parts[0], 10) || 9;
    const m = parseInt(parts[1], 10) || 0;
    const p = h >= 12 ? 'PM' : 'AM';
    let h12 = h % 12;
    if (h12 === 0) h12 = 12;

    setClockHour(h12);
    setClockMinute(m);
    setClockPeriod(p);
    setClockMode('hour');
    setClockModalOpen(true);
  };

  const closeClockPickerModal = () => {
    setClockModalOpen(false);
  };

  const nudgeClock = (dir) => {
    if (clockMode === 'hour') {
      let h = clockHour + dir;
      if (h > 12) h = 1;
      if (h < 1) h = 12;
      setClockHour(h);
    } else {
      let m = (clockMinute + dir + 60) % 60;
      setClockMinute(m);
    }
  };

  const selectClockHour = (h) => {
    setClockHour(h);
    // Smooth auto-advance to minute mode
    setTimeout(() => {
      setClockMode('minute');
    }, 280);
  };

  const selectClockMinute = (m) => {
    setClockMinute(m);
  };

  const setClockPreset = (preset24) => {
    const parts = preset24.split(':');
    let h = parseInt(parts[0], 10) || 9;
    const m = parseInt(parts[1], 10) || 0;
    const p = h >= 12 ? 'PM' : 'AM';
    let h12 = h % 12;
    if (h12 === 0) h12 = 12;

    setClockHour(h12);
    setClockMinute(m);
    setClockPeriod(p);
  };

  const applyClockPickerTime = () => {
    const h24 = clockPeriod === 'PM' ? (clockHour % 12 + 12) : (clockHour % 12);
    const time24 = `${String(h24).padStart(2, '0')}:${String(clockMinute).padStart(2, '0')}`;

    if (clockTargetField === 'shiftStartTime') {
      setForm(prev => ({ ...prev, shiftStartTime: time24 }));
    } else if (clockTargetField === 'shiftEndTime') {
      setForm(prev => ({ ...prev, shiftEndTime: time24 }));
    } else if (clockTargetField === 'simInTime') {
      setSimInTime(time24);
    } else if (clockTargetField === 'simOutTime') {
      setSimOutTime(time24);
    }

    closeClockPickerModal();
    toast(`${clockModalTitle} set to ${formatTime12(time24)}`, 'success');
  };

  // Dial drag angle computation
  const handleDialPointer = useCallback((e) => {
    if (!clockDialRef.current) return;
    const rect = clockDialRef.current.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;

    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    let angleDeg = (Math.atan2(dy, dx) * 180 / Math.PI + 90 + 360) % 360;

    if (clockMode === 'hour') {
      let h = Math.round(angleDeg / 30) % 12;
      if (h === 0) h = 12;
      setClockHour(h);
    } else {
      let m = Math.round(angleDeg / 6) % 60;
      setClockMinute(m);
    }
  }, [clockMode]);

  const onDialMouseDown = (e) => {
    isDraggingClockRef.current = true;
    handleDialPointer(e);
  };

  const onDialMouseMove = (e) => {
    if (!isDraggingClockRef.current) return;
    handleDialPointer(e);
  };

  const onDialMouseUp = () => {
    if (isDraggingClockRef.current) {
      isDraggingClockRef.current = false;
      if (clockMode === 'hour') {
        setTimeout(() => setClockMode('minute'), 250);
      }
    }
  };

  // -------------------------------------------------------------
  // SIMULATOR STATE (PURE CLIENT-SIDE IN-MEMORY SANDBOX)
  // -------------------------------------------------------------
  const [simInTime, setSimInTime] = useState('09:34');
  const [simOutTime, setSimOutTime] = useState('18:30');
  const [simShifts, setSimShifts] = useState(() => [
    { start: form.shiftStartTime || '09:30', end: form.shiftEndTime || '18:30' }
  ]);

  const handleAddSimShift = () => {
    setSimShifts(prev => {
      if (prev.length >= 3) return prev;
      const last = prev[prev.length - 1] || { start: '09:30', end: '18:30' };
      const nextStartMin = (timeToMins(last.start) + 60) % 1440;
      const nextEndMin = (timeToMins(last.end) + 60) % 1440;
      const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      return [...prev, { start: fmt(nextStartMin), end: fmt(nextEndMin) }];
    });
  };

  const handleUpdateSimShift = (idx, field, val) => {
    setSimShifts(prev => prev.map((s, i) => (i === idx ? { ...s, [field]: val } : s)));
  };

  const handleRemoveSimShift = (idx) => {
    setSimShifts(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const simOutcome = useMemo(() => {
    const inM = timeToMins(simInTime);
    const outM = timeToMins(simOutTime);
    const activeSimShifts = (simShifts && simShifts.length > 0)
      ? simShifts
      : [{ start: form.shiftStartTime || '09:30', end: form.shiftEndTime || '18:30' }];

    // Smart Multi-Shift Matching: find closest shift start to punch-in + window bounds
    let earliestStartM = Infinity;
    let latestStartM = -Infinity;
    let matchedShift = activeSimShifts[0];
    let bestDist = Infinity;

    activeSimShifts.forEach(s => {
      const sM = timeToMins(s.start || '09:30');
      if (sM < earliestStartM) earliestStartM = sM;
      if (sM > latestStartM) latestStartM = sM;
      const diff = Math.abs(inM - sM);
      const wrapDist = Math.min(diff, 1440 - diff);
      if (wrapDist < bestDist) {
        bestDist = wrapDist;
        matchedShift = s;
      }
    });

    const isMultiShift = activeSimShifts.length > 1;
    const shiftStartM = timeToMins(matchedShift.start || '09:30');
    const shiftEndM = timeToMins(matchedShift.end || '18:30');
    const requiredMins = shiftEndM > shiftStartM ? (shiftEndM - shiftStartM) : ((1440 - shiftStartM) + shiftEndM);

    const lateGrace = Number(form.lateGraceMinutes ?? 5);
    const earlyGrace = Number(form.earlyGraceMinutes ?? 5);
    const waiveGrace = Boolean(form.waiveGraceUnderThreshold !== false);

    const lateAnchorM = shiftStartM;
    const rawLate = Math.max(0, inM - lateAnchorM);
    const lateEval = applyThresholdGrace(rawLate, lateGrace, waiveGrace);
    const effectiveLateM = lateEval.effectiveMinutes;
    const isLateWaived = lateEval.waived;

    let inVerdict = {
      text: isMultiShift
        ? `Within Shift Window (${formatTime12(matchedShift.start)}–${formatTime12(matchedShift.end)})`
        : 'On-Time Arrival (No late)',
      className: 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200'
    };
    if (rawLate > 0) {
      if (isLateWaived) {
        inVerdict = {
          text: `Within ${lateGrace}m Grace • Waived (Present)`,
          className: 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200'
        };
      } else {
        inVerdict = {
          text: waiveGrace && lateGrace > 0
            ? `Late (${formatTime12(simInTime)} - LT-${effectiveLateM} [exceeded ${lateGrace}m grace])`
            : `Late (${formatTime12(simInTime)} - LT-${effectiveLateM})`,
          className: 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200'
        };
      }
    }

    const effectiveShiftEndM = shiftEndM < shiftStartM ? shiftEndM + 1440 : shiftEndM;
    const effectiveOutM = (outM < inM || (shiftEndM < shiftStartM && outM < shiftStartM)) ? outM + 1440 : outM;
    const rawEarly = Math.max(0, effectiveShiftEndM - effectiveOutM);
    const earlyEval = applyThresholdGrace(rawEarly, earlyGrace, waiveGrace);
    const effectiveEarlyM = earlyEval.effectiveMinutes;
    const isEarlyWaived = earlyEval.waived;

    let outVerdict = {
      text: `On Time (${formatTime12(simOutTime)})`,
      className: 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
    };
    if (rawEarly > 0) {
      if (isEarlyWaived) {
        outVerdict = {
          text: `Within ${earlyGrace}m Buffer • Allowed Departure`,
          className: 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200'
        };
      } else {
        outVerdict = {
          text: waiveGrace && earlyGrace > 0
            ? `Early Out (${formatTime12(simOutTime)} - EG-${effectiveEarlyM} [exceeded ${earlyGrace}m grace])`
            : `Early Out (${formatTime12(simOutTime)} - ${effectiveEarlyM}m Early)`,
          className: 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200'
        };
      }
    }

    let durationMins = effectiveOutM - inM;
    if (durationMins < 0) durationMins = 0;

    const { absentCeilingMin: simAbsentCeilingMin, fullDayMin: simFullDayMin } = resolveDurationThresholdsMin(form, requiredMins);

    let musterCode = 'P';
    if (durationMins < simAbsentCeilingMin) {
      musterCode = 'A';
    } else if (durationMins < simFullDayMin) {
      musterCode = 'HD';
    } else if (isMultiShift) {
      if (effectiveLateM > 0) {
        musterCode = `LT-${effectiveLateM}`;
      } else if (durationMins >= requiredMins) {
        musterCode = 'P';
      } else {
        const egVal = effectiveEarlyM > 0 ? effectiveEarlyM : Math.max(1, requiredMins - durationMins);
        musterCode = `EG-${egVal}`;
      }
    } else if (effectiveLateM > 0) {
      musterCode = `LT-${effectiveLateM}`;
    } else if (effectiveEarlyM > 0) {
      musterCode = `EG-${effectiveEarlyM}`;
    }

    const durLabel = `${Math.floor(durationMins / 60)}h ${String(durationMins % 60).padStart(2, '0')}m`;
    const reqLabel = `${Math.floor(requiredMins / 60)}h ${String(requiredMins % 60).padStart(2, '0')}m`;

    let dayVerdict = {
      text: `${musterCode} • ${durLabel} worked (Target ${reqLabel})`,
      className: musterCode === 'P'
        ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200'
        : (musterCode === 'HD'
          ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200'
          : 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200')
    };

    const otBufferMins = Number(form.overtimeBufferMinutes || 60);
    const rawOtMins = Math.max(0, durationMins - requiredMins);
    let otVerdict = {
      text: `0m OT (≤ ${otBufferMins}m buffer)`,
      className: 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300'
    };
    if (rawOtMins >= otBufferMins && effectiveOutM >= effectiveShiftEndM) {
      otVerdict = {
        text: `${Math.floor(rawOtMins / 60)}h ${String(rawOtMins % 60).padStart(2, '0')}m Approved OT`,
        className: 'bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-200'
      };
    }

    let comparison = isMultiShift
      ? `Multi-Shift (${activeSimShifts.length} shifts): Closest shift ${formatTime12(matchedShift.start)}–${formatTime12(matchedShift.end)} (Window start up to ${formatTime12(`${String(Math.floor(latestStartM / 60)).padStart(2, '0')}:${String(latestStartM % 60).padStart(2, '0')}`)} + ${lateGrace}m grace). Worked ${durLabel} vs ${reqLabel} required → ${musterCode}.`
      : `Single Shift (${formatTime12(matchedShift.start)}–${formatTime12(matchedShift.end)}): Worked ${durLabel} vs ${reqLabel} required → ${musterCode}.`;

    return {
      musterCode,
      inVerdict,
      outVerdict,
      dayVerdict,
      otVerdict,
      comparison,
      inDisplay: formatTime12(simInTime),
      outDisplay: formatTime12(simOutTime)
    };
  }, [simInTime, simOutTime, simShifts, form]);

  // Effective global Half-Day cutoff avoids gaps when Half Day Minimum > Absent Ceiling
  const effectiveAbsentHours = useMemo(() => {
    const absVal = Number(form.absentCeilingHours || 0);
    const halfVal = Number(form.halfDayMinHours || 0);
    return Math.max(absVal, halfVal);
  }, [form.absentCeilingHours, form.halfDayMinHours]);

  // Dynamically detect distinct shift durations from org shifts + saved overrides
  const detectedShiftDurations = useMemo(() => {
    const byKey = new Map();
    const shiftList = (Array.isArray(shifts) && shifts.length > 0)
      ? shifts
      : (Array.isArray(currentOrgConfig?.shifts) ? currentOrgConfig.shifts : []);

    shiftList.forEach((s) => {
      const st = String(s?.start_time || s?.startTime || '').trim();
      const en = String(s?.end_time || s?.endTime || '').trim();
      if (!st || !en) return;
      const [sh, sm] = st.split(':').map(Number);
      const [eh, em] = en.split(':').map(Number);
      if (isNaN(sh) || isNaN(sm) || isNaN(eh) || isNaN(em)) return;
      const sMin = sh * 60 + sm;
      const eMin = eh * 60 + em;
      const spanMin = eMin > sMin ? (eMin - sMin) : ((1440 - sMin) + eMin);
      if (spanMin <= 0) return;
      const hrs = Math.round((spanMin / 60) * 100) / 100;
      const key = String(hrs);
      if (!byKey.has(key)) byKey.set(key, { key, hours: hrs, shiftNames: [] });
      if (s?.name) byKey.get(key).shiftNames.push(s.name);
    });

    Object.keys(form.shiftHourThresholds || {}).forEach((rawKey) => {
      const hrs = parseFloat(String(rawKey).replace(/h$/i, '').trim());
      if (!Number.isFinite(hrs) || hrs <= 0) return;
      const normKey = String(Math.round(hrs * 100) / 100);
      if (!byKey.has(normKey)) byKey.set(normKey, { key: normKey, hours: Math.round(hrs * 100) / 100, shiftNames: [] });
    });

    return Array.from(byKey.values()).sort((a, b) => a.hours - b.hours);
  }, [shifts, currentOrgConfig?.shifts, form.shiftHourThresholds]);

  const customShiftRuleCount = useMemo(() => {
    const map = form.shiftHourThresholds || {};
    return Object.values(map).filter(v => v && (v.absentCeilingHours || v.halfDayMinHours || v.fullDayMinHours)).length;
  }, [form.shiftHourThresholds]);

  const updateShiftHourThreshold = (durationKey, field, rawValue) => {
    setForm((prev) => {
      const nextMap = { ...(prev.shiftHourThresholds || {}) };
      const curEntry = { ...(nextMap[durationKey] || {}) };
      if (rawValue === '' || rawValue === null || rawValue === undefined) {
        delete curEntry[field];
      } else {
        const parsed = parseFloat(rawValue);
        if (Number.isFinite(parsed) && parsed > 0) {
          curEntry[field] = parsed;
        } else {
          delete curEntry[field];
        }
      }
      if (Object.keys(curEntry).length === 0) {
        delete nextMap[durationKey];
      } else {
        nextMap[durationKey] = curEntry;
      }
      return { ...prev, shiftHourThresholds: nextMap };
    });
  };

  const clearShiftHourThreshold = (durationKey) => {
    setForm((prev) => {
      const nextMap = { ...(prev.shiftHourThresholds || {}) };
      delete nextMap[durationKey];
      return { ...prev, shiftHourThresholds: nextMap };
    });
  };

  // Spectrum Bar Widths Calculation (Card 2)
  const spectrumWidths = useMemo(() => {
    const full = Math.max(0.1, Number(form.fullDayMinHours || 7.5));
    const absent = Math.max(0.1, effectiveAbsentHours || Number(form.absentCeilingHours || 4.0));
    const baseline = Math.max(11, full + 2);

    const absentPct = Math.min(40, Math.max(15, (absent / baseline) * 100));
    const halfPct = Math.min(40, Math.max(15, ((Math.max(0.1, full - absent)) / baseline) * 100));
    const fullPct = Math.max(25, 100 - absentPct - halfPct);

    return {
      absent: `${absentPct.toFixed(1)}%`,
      half: `${halfPct.toFixed(1)}%`,
      full: `${fullPct.toFixed(1)}%`
    };
  }, [form.fullDayMinHours, form.absentCeilingHours, effectiveAbsentHours]);

  // Handlers for Save & Reset (persists to PostgreSQL via PUT /api/rules)
  const handleSaveRules = async () => {
    if (rulesSaving) return;
    if (!canEditRules) {
      toast('You do not have permission to edit attendance rules.', 'error');
      return;
    }
    const res = await saveRules(form, currentOrgKey);
    if (res && res.ok === false) {
      toast(res.error || 'Failed to save attendance rules to server.', 'error');
      return;
    }
    if (reloadFromCloud) await reloadFromCloud(currentOrgKey);
    if (reloadShifts) await reloadShifts(currentOrgKey);
    setShowAppliedBanner(true);
    toast(res?.message || 'Attendance rules saved to database and applied live across all rosters!', 'success');
  };

  const handleResetDefaults = async () => {
    if (rulesSaving) return;
    if (!canEditRules) {
      toast('You do not have permission to reset attendance rules.', 'error');
      return;
    }
    if (window.confirm('Reset all attendance rules to company factory defaults?')) {
      const resetForm = { ...DEFAULT_ATTENDANCE_RULES };
      const res = await saveRules(resetForm, currentOrgKey);
      if (res && res.ok === false) {
        toast(res.error || 'Failed to reset attendance rules on server.', 'error');
        return;
      }
      setForm(resetForm);
      if (reloadFromCloud) await reloadFromCloud(currentOrgKey);
      if (reloadShifts) await reloadShifts(currentOrgKey);

      setShowAppliedBanner(false);
      toast('Attendance rules reset to factory defaults and saved.', 'info');
    }
  };

  // Clock Hand Angles for SVG
  const hourDeg = useMemo(() => {
    return ((clockHour % 12) * 30) + (clockMinute * 0.5);
  }, [clockHour, clockMinute]);

  const minuteDeg = useMemo(() => {
    return clockMinute * 6;
  }, [clockMinute]);

  return (
    <div id="admin-pane-rules" style={{ backgroundColor: '#FFFBFB' }} className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative">
      <div id="module-admin-rules" className="flex-1 flex flex-col overflow-visible relative">
        <div
          className="max-w-6xl w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-8 space-y-6"
          style={{ paddingBottom: '80px' }}
        >

          {/* TOP STAGE HEADER & ACTIONS */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1.5px solid #FECACA',
              borderTop: '4px solid #DC2626',
              boxShadow: '0 10px 28px -12px rgba(220, 38, 38, 0.14)'
            }}
            className="rounded-2xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4"
          >
            <div>
              <h2
                className="font-extrabold tracking-tight text-slate-900"
                style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
              >
                Attendance Rules &amp; Regulation
              </h2>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={handleResetDefaults}
                style={{
                  backgroundColor: '#FFFFFF',
                  color: '#B91C1C',
                  border: '1px solid #FECACA'
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold hover:bg-red-50 shadow-2xs transition cursor-pointer"
              >
                <i className="fa-solid fa-arrow-rotate-left text-[11px]"></i>
                <span>Reset Defaults</span>
              </button>
              <button
                type="button"
                id="btn-save-rules"
                disabled={rulesSaving}
                onClick={handleSaveRules}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)',
                  opacity: rulesSaving ? 0.65 : 1
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold hover:opacity-95 transition cursor-pointer"
              >
                <i className={`fa-solid ${rulesSaving ? 'fa-spinner fa-spin' : 'fa-floppy-disk'} text-[11px]`}></i>
                <span>{rulesSaving ? 'Saving...' : 'Save & Apply Live'}</span>
              </button>
            </div>
          </div>

          {/* LIVE RECALCULATION BANNER (Hidden by default, shown on save) */}
          {showAppliedBanner && (
            <div
              id="rules-applied-banner"
              className="flex items-center justify-between p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 shadow-soft animate-fade-in"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <i className="fa-solid fa-circle-check text-xs"></i>
                </div>
                <div>
                  <div className="text-xs font-bold" id="rules-banner-text">Attendance rules applied successfully!</div>
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    All Employee Master punches, Department Matrix tallies, and Executive Muster have been updated live.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAppliedBanner(false)}
                className="p-1 text-emerald-600 hover:text-emerald-800 dark:text-emerald-400 transition cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>
          )}

          {/* ACCORDION CONTROLS BAR */}
          <div
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
            className="flex items-center justify-between p-3.5 rounded-2xl mb-4 shadow-2xs"
          >
            <div className="flex items-center gap-2.5">
              <span
                style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-xs"
              >
                <i className="fa-solid fa-layer-group"></i>
              </span>
              <div>
                <span className="text-xs font-extrabold text-slate-900">Attendance Policy Modules (7)</span>
                <span className="text-[11px] text-slate-500 font-normal ml-2 hidden sm:inline">
                  • Click any policy row to expand settings and customize thresholds
                </span>
              </div>
            </div>
            <button
              type="button"
              id="btn-toggle-all-rules"
              onClick={toggleAllAccordions}
              style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold hover:opacity-90 transition shadow-2xs cursor-pointer"
            >
              <i
                id="icon-toggle-all-rules"
                className={`fa-solid fa-arrows-up-down text-[10px] text-red-600 transition-transform ${allExpanded ? 'rotate-180' : ''}`}
              ></i>
              <span id="text-toggle-all-rules">{allExpanded ? 'Collapse All' : 'Expand All'}</span>
            </button>
          </div>

          {/* ACCORDIONS LIST */}
          <div className="space-y-3.5" id="rules-accordion-list">

            {/* ACCORDION ROW 0: SINGLE PUNCH POLICY */}
            <div
              className="rounded-2xl bg-white dark:bg-honda-cardDark border border-slate-200/80 dark:border-white/10 shadow-sm transition-all overflow-hidden"
              id="rule-acc-card-0"
            >
              <div
                onClick={() => toggleAccordion(0)}
                className="p-4 sm:p-5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center shrink-0 shadow-2xs">
                    <i className="fa-solid fa-fingerprint text-base"></i>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[13px] font-bold text-slate-900 dark:text-white">Single Punch Policy</h3>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/40 font-mono">
                        Punch Rule
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      How should the system treat an employee with only one punch in a day?
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span
                    id="rule-acc-sum-0"
                    className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-200/80 dark:border-amber-800/40 hidden sm:inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-circle-check text-[9px]"></i>
                    <span id="rule-acc-sum-0-txt">
                      Today: {form.singlePunchPolicy || 'MP'} · Past: {form.singlePunchPastDayPolicy || 'MP'}
                    </span>
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/5 flex items-center justify-center text-slate-400">
                    <i
                      id="rule-acc-chev-0"
                      className={`fa-solid fa-chevron-down text-xs transition-transform duration-300 ${openAccordions[0] ? 'rotate-180' : ''}`}
                    ></i>
                  </div>
                </div>
              </div>

              {openAccordions[0] && (
                <div id="rule-acc-body-0" className="p-5 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-4">
                  {/* Row 1: Today (Temporary status before punch-out) */}
                  <div className="space-y-2">
                    <div>
                      <div className="text-xs font-extrabold text-slate-900">
                        1. Today — Temporary Status Before Punch-Out
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Shown temporarily today while the employee has punched in once and has not punched out yet. Automatically recalculates on punch-out.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {[
                        { code: 'P', title: 'P — Present', desc: 'Show Present temporarily until punch-out arrives' },
                        { code: 'MP', title: 'MP — Missing Punch', desc: 'Show Missing Punch (MP) until second punch arrives' },
                        { code: 'HD', title: 'HD — Half Day', desc: 'Show Half Day temporarily until punch-out arrives' },
                        { code: 'A', title: 'A — Absent', desc: 'Keep Absent until second valid punch arrives' }
                      ].map(opt => {
                        const selected = String(form.singlePunchPolicy || 'MP').toUpperCase() === opt.code;
                        return (
                          <button
                            key={`today-${opt.code}`}
                            type="button"
                            disabled={!canEditRules}
                            onClick={() => setForm(prev => ({ ...prev, singlePunchPolicy: opt.code }))}
                            className={`p-3 rounded-xl border text-left transition cursor-pointer ${selected
                              ? 'bg-slate-100 border-slate-900 ring-1 ring-slate-900/20'
                              : 'bg-slate-50/60 border-slate-200 hover:border-slate-400'
                              }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className={`text-xs font-extrabold ${selected ? 'text-slate-900' : 'text-slate-800'}`}>
                                {opt.title}
                              </span>
                              <span className={`w-4 h-4 rounded-full border flex items-center justify-center ${selected ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300'}`}>
                                {selected && <i className="fa-solid fa-check text-[8px]"></i>}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Row 2: Past Days (End of Day / No Punch-Out) */}
                  <div className="space-y-2 pt-3 border-t border-slate-100">
                    <div>
                      <div className="text-xs font-extrabold text-slate-900">
                        2. Past Days — End of Day (No Punch-Out Recorded)
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Final status once the day is over and only 1 punch (IN-only or OUT-only) was recorded.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {[
                        { code: 'MP', title: 'MP — Missing Punch', desc: 'Mark as Missing Punch (MP) at end of day (Recommended)' },
                        { code: 'A', title: 'A — Absent', desc: 'Mark as Absent (A) if punch-out is missing' },
                        { code: 'HD', title: 'HD — Half Day', desc: 'Count single-punch day as Half Day (0.5 day)' },
                        { code: 'P', title: 'P — Present', desc: 'Count single-punch day as full Present (1.0 day)' }
                      ].map(opt => {
                        const selected = String(form.singlePunchPastDayPolicy || 'MP').toUpperCase() === opt.code;
                        return (
                          <button
                            key={`past-${opt.code}`}
                            type="button"
                            disabled={!canEditRules}
                            onClick={() => setForm(prev => ({ ...prev, singlePunchPastDayPolicy: opt.code }))}
                            className={`p-3 rounded-xl border text-left transition cursor-pointer ${selected
                              ? 'bg-slate-100 border-slate-900 ring-1 ring-slate-900/20'
                              : 'bg-slate-50/60 border-slate-200 hover:border-slate-400'
                              }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className={`text-xs font-extrabold ${selected ? 'text-slate-900' : 'text-slate-800'}`}>
                                {opt.title}
                              </span>
                              <span className={`w-4 h-4 rounded-full border flex items-center justify-center ${selected ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300'}`}>
                                {selected && <i className="fa-solid fa-check text-[8px]"></i>}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50/70 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-extrabold text-slate-900">
                        Duplicate / Repeat Punch Window (mins)
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        If an employee taps the biometric machine twice within this window, treat it as a single punch instead of IN &amp; OUT.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        min={1}
                        max={60}
                        disabled={!canEditRules}
                        value={form.duplicatePunchMinutes ?? 15}
                        onChange={(e) => setForm(prev => ({
                          ...prev,
                          duplicatePunchMinutes: e.target.value === '' ? '' : Math.max(1, Math.min(60, parseInt(e.target.value, 10) || 1))
                        }))}
                        className="w-20 h-9 rounded-xl px-2.5 text-xs font-extrabold text-slate-900 bg-white border border-slate-300 text-center"
                      />
                      <span className="text-xs font-bold text-slate-500">mins</span>
                    </div>
                  </div>
                  {canEditRules && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={rulesSaving}
                        onClick={handleSaveRules}
                        style={{
                          backgroundColor: '#0F172A',
                          color: '#FFFFFF',
                          opacity: rulesSaving ? 0.65 : 1
                        }}
                        className="px-4 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer hover:opacity-90"
                      >
                        {rulesSaving ? 'Saving...' : 'Save Policy'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ACCORDION ROW 1: SHIFT TIMINGS & GRACE PERIODS */}
            <div
              className="rounded-2xl bg-white dark:bg-honda-cardDark border border-slate-200/80 dark:border-white/10 shadow-sm transition-all overflow-hidden"
              id="rule-acc-card-1"
            >
              <div
                onClick={() => toggleAccordion(1)}
                className="p-4 sm:p-5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center shrink-0 shadow-2xs">
                    <i className="fa-regular fa-clock text-base"></i>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[13px] font-bold text-slate-900 dark:text-white">Shift Timings &amp; Grace Periods</h3>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/40 font-mono">
                        Punctuality
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      Shift boundaries, late check-in grace period, and early out buffer
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span
                    id="rule-acc-sum-1"
                    className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-200/80 dark:border-amber-800/40 hidden sm:inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-circle-check text-[9px]"></i>
                    <span id="rule-acc-sum-1-txt">
                      {formatTime12(form.shiftStartTime)} – {formatTime12(form.shiftEndTime)} • {form.lateGraceMinutes}m Grace
                    </span>
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/5 flex items-center justify-center text-slate-400">
                    <i
                      id="rule-acc-chev-1"
                      className={`fa-solid fa-chevron-down text-xs transition-transform duration-300 ${openAccordions[1] ? 'rotate-180' : ''}`}
                    ></i>
                  </div>
                </div>
              </div>

              {openAccordions[1] && (
                <div id="rule-acc-body-1" className="p-5 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-4">
                  {/* Standard Shift Range with Clock Theme Picker Model */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Standard Shift Start
                      </label>
                      <div
                        className="relative flex items-center group cursor-pointer"
                        onClick={() => openClockPickerModal('shiftStartTime', 'Standard Shift Start')}
                      >
                        <div className="w-full bg-slate-50 dark:bg-black/20 border border-slate-200/90 dark:border-white/10 rounded-xl px-3 py-2 flex items-center justify-between group-hover:border-amber-500 transition shadow-2xs">
                          <div className="flex items-center gap-2.5">
                            <span className="w-6 h-6 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center text-xs">
                              <i className="fa-solid fa-arrow-right-to-bracket text-[10px]"></i>
                            </span>
                            <span id="display-shift-start" className="text-xs font-mono font-extrabold text-slate-900 dark:text-white">
                              {formatTime12(form.shiftStartTime)}
                            </span>
                            <input type="hidden" id="rule-shift-start" value={form.shiftStartTime || "09:30"} />
                          </div>
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-600 group-hover:text-amber-700 transition">
                            <i className="fa-solid fa-clock text-xs"></i>
                            <span className="text-[10px] font-bold tracking-tight">Clock</span>
                          </span>
                        </div>
                      </div>
                      <span className="text-[10px] text-slate-400 mt-1 block">
                        Expected morning arrival time (<span id="helper-shift-start">{formatTime12(form.shiftStartTime)}</span>)
                      </span>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Standard Shift End
                      </label>
                      <div
                        className="relative flex items-center group cursor-pointer"
                        onClick={() => openClockPickerModal('shiftEndTime', 'Standard Shift End')}
                      >
                        <div className="w-full bg-slate-50 dark:bg-black/20 border border-slate-200/90 dark:border-white/10 rounded-xl px-3 py-2 flex items-center justify-between group-hover:border-amber-500 transition shadow-2xs">
                          <div className="flex items-center gap-2.5">
                            <span className="w-6 h-6 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center text-xs">
                              <i className="fa-solid fa-arrow-right-from-bracket text-[10px]"></i>
                            </span>
                            <span id="display-shift-end" className="text-xs font-mono font-extrabold text-slate-900 dark:text-white">
                              {formatTime12(form.shiftEndTime)}
                            </span>
                            <input type="hidden" id="rule-shift-end" value={form.shiftEndTime || "18:30"} />
                          </div>
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-600 group-hover:text-amber-700 transition">
                            <i className="fa-solid fa-clock text-xs"></i>
                            <span className="text-[10px] font-bold tracking-tight">Clock</span>
                          </span>
                        </div>
                      </div>
                      <span className="text-[10px] text-slate-400 mt-1 block">
                        Scheduled evening departure time (<span id="helper-shift-end">{formatTime12(form.shiftEndTime)}</span>)
                      </span>
                    </div>
                  </div>

                  {/* Late Grace Period Slider */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-md bg-amber-500/10 text-amber-600 flex items-center justify-center text-[10px]">
                          <i className="fa-solid fa-stopwatch"></i>
                        </span>
                        <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          Late Check-In Grace Period
                        </label>
                      </div>
                      <span id="label-late-grace-val" className="text-xs font-mono font-extrabold text-amber-600">
                        {Number(form.lateGraceMinutes || 0)} Mins
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        id="rule-late-grace"
                        min="0"
                        max="60"
                        step="1"
                        value={Number(form.lateGraceMinutes || 0)}
                        onChange={(e) => setForm(prev => ({ ...prev, lateGraceMinutes: Number(e.target.value) }))}
                        className="flex-1 accent-amber-600 cursor-pointer"
                      />
                      <input
                        type="number"
                        id="rule-late-grace-num"
                        min="0"
                        max="60"
                        placeholder="0"
                        value={form.lateGraceMinutes === 0 || form.lateGraceMinutes === '' || form.lateGraceMinutes == null ? '' : form.lateGraceMinutes}
                        onChange={(e) => setForm(prev => ({ ...prev, lateGraceMinutes: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                        onBlur={(e) => { if (e.target.value === '') setForm(prev => ({ ...prev, lateGraceMinutes: 0 })); }}
                        className="w-16 bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg px-2 py-1 text-xs font-mono font-bold text-center text-slate-800 dark:text-slate-200"
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-slate-400 pt-0.5">
                      <span>
                        Punches up to <strong className="text-slate-700 dark:text-slate-300" id="text-late-grace-min">{Number(form.lateGraceMinutes || 0)}</strong> mins after shift start (<span id="text-shift-start-grace">{calculateGraceTime(form.shiftStartTime, Number(form.lateGraceMinutes || 0))}</span>) are exempt from late penalty.
                      </span>
                      <div className="flex items-center gap-1 shrink-0 ml-2">
                        {[0, 5, 10, 15].map(m => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setForm(prev => ({ ...prev, lateGraceMinutes: m }))}
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold border transition ${form.lateGraceMinutes === m
                              ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-200'
                              : 'bg-white dark:bg-white/5 text-slate-500 border-slate-200 dark:border-white/10 hover:bg-slate-100'
                              }`}
                          >
                            {m === 0 ? '0m Strict' : m === 5 ? '5m Standard' : m === 15 ? '15m Biometric V4' : `${m}m`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Early Out Buffer Slider */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-md bg-amber-500/10 text-amber-600 flex items-center justify-center text-[10px]">
                          <i className="fa-solid fa-person-walking-arrow-right"></i>
                        </span>
                        <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          Shift End / Early Out Buffer
                        </label>
                      </div>
                      <span id="label-early-grace-val" className="text-xs font-mono font-extrabold text-amber-600">
                        {Number(form.earlyGraceMinutes || 0)} Mins
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        id="rule-early-grace"
                        min="0"
                        max="60"
                        step="1"
                        value={Number(form.earlyGraceMinutes || 0)}
                        onChange={(e) => setForm(prev => ({ ...prev, earlyGraceMinutes: Number(e.target.value) }))}
                        className="flex-1 accent-amber-600 cursor-pointer"
                      />
                      <input
                        type="number"
                        id="rule-early-grace-num"
                        min="0"
                        max="60"
                        placeholder="0"
                        value={form.earlyGraceMinutes === 0 || form.earlyGraceMinutes === '' || form.earlyGraceMinutes == null ? '' : form.earlyGraceMinutes}
                        onChange={(e) => setForm(prev => ({ ...prev, earlyGraceMinutes: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                        onBlur={(e) => { if (e.target.value === '') setForm(prev => ({ ...prev, earlyGraceMinutes: 0 })); }}
                        className="w-16 bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg px-2 py-1 text-xs font-mono font-bold text-center text-slate-800 dark:text-slate-200"
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-slate-400 pt-0.5">
                      <span>
                        Punches up to <strong className="text-slate-700 dark:text-slate-300" id="text-early-grace-min">{Number(form.earlyGraceMinutes || 0)}</strong> mins before shift end (<span id="text-shift-end-grace">{calculateGraceTime(form.shiftEndTime, -Number(form.earlyGraceMinutes || 0))}</span>) are not marked as early out.
                      </span>
                      <div className="flex items-center gap-1 shrink-0 ml-2">
                        {[0, 5, 10].map(m => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setForm(prev => ({ ...prev, earlyGraceMinutes: m }))}
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold border transition ${form.earlyGraceMinutes === m
                              ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-200'
                              : 'bg-white dark:bg-white/5 text-slate-500 border-slate-200 dark:border-white/10 hover:bg-slate-100'
                              }`}
                          >
                            {m}m
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Waive Grace Checkbox */}
                  <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="rule-waive-grace"
                      checked={form.waiveGraceUnderThreshold}
                      onChange={(e) => setForm(prev => ({ ...prev, waiveGraceUnderThreshold: e.target.checked }))}
                      className="w-4 h-4 accent-amber-600 rounded cursor-pointer"
                    />
                    <div>
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                        Waive Late Marking under grace threshold (Full Day present without LT tag)
                      </span>
                      <span className="text-[10px] text-slate-400 block">
                        When enabled, arrival between shift start and grace minute is recorded as clean on-time attendance.
                      </span>
                    </div>
                  </label>
                </div>
              )}
            </div>

            {/* ACCORDION ROW 2: WORKING HOURS & DAY STATUS THRESHOLDS */}
            <div
              className="rounded-2xl bg-white dark:bg-honda-cardDark border border-slate-200/80 dark:border-white/10 shadow-sm transition-all overflow-hidden"
              id="rule-acc-card-2"
            >
              <div
                onClick={() => toggleAccordion(2)}
                className="p-4 sm:p-5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center shrink-0 shadow-2xs">
                    <i className="fa-solid fa-business-time text-base"></i>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[13px] font-bold text-slate-900 dark:text-white">Working Hours &amp; Day Status Thresholds</h3>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/40 font-mono">
                        Classification
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      Minimum required hours for Full Day, Half Day, and Absent calculation
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span
                    id="rule-acc-sum-2"
                    className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-200/80 dark:border-amber-800/40 hidden sm:inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-circle-check text-[9px]"></i>
                    <span id="rule-acc-sum-2-txt">
                      Full: {formatDurationHm(form.fullDayMinHours)} • Half: {formatDurationHm(effectiveAbsentHours)} • Absent: &lt; {formatDurationHm(effectiveAbsentHours)}
                      {customShiftRuleCount > 0 ? ` • +${customShiftRuleCount} shift rule${customShiftRuleCount > 1 ? 's' : ''}` : ''}
                    </span>
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/5 flex items-center justify-center text-slate-400">
                    <i
                      id="rule-acc-chev-2"
                      className={`fa-solid fa-chevron-down text-xs transition-transform duration-300 ${openAccordions[2] ? 'rotate-180' : ''}`}
                    ></i>
                  </div>
                </div>
              </div>

              {openAccordions[2] && (
                <div id="rule-acc-body-2" className="p-5 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-4">
                  {/* Dynamic Duration Spectrum Bar */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="text-slate-600 dark:text-slate-300">Duration Classification Spectrum</span>
                      <span className="text-slate-400 font-mono text-[10px]">Dealership Shift Baseline (0 to 11+ Hours)</span>
                    </div>

                    <div className="w-full h-8 rounded-xl overflow-hidden flex border border-slate-200/80 text-[10.5px] font-bold text-white shadow-2xs font-mono">
                      <div
                        id="bar-absent"
                        style={{
                          width: spectrumWidths.absent,
                          background: 'linear-gradient(90deg, #F43F5E 0%, #E11D48 100%)',
                          color: '#FFFFFF'
                        }}
                        className="flex items-center justify-center transition-all duration-300"
                      >
                        <span>Absent (&lt; <span id="spectrum-range-absent">{formatDurationHm(effectiveAbsentHours)}</span>)</span>
                      </div>
                      <div
                        id="bar-halfday"
                        style={{
                          width: spectrumWidths.half,
                          background: 'linear-gradient(90deg, #F59E0B 0%, #D97706 100%)',
                          color: '#FFFFFF'
                        }}
                        className="flex items-center justify-center transition-all duration-300 border-x border-white/20"
                      >
                        <span>Half Day (<span id="spectrum-range-halfday">{formatDurationHm(effectiveAbsentHours)} – {formatDurationHm(form.fullDayMinHours)}</span>)</span>
                      </div>
                      <div
                        id="bar-fullday"
                        style={{
                          width: spectrumWidths.full,
                          background: 'linear-gradient(90deg, #10B981 0%, #059669 100%)',
                          color: '#FFFFFF'
                        }}
                        className="flex items-center justify-center transition-all duration-300"
                      >
                        <span>Full Day (≥ <span id="spectrum-range-fullday">{formatDurationHm(form.fullDayMinHours)}</span>)</span>
                      </div>
                    </div>
                  </div>

                  {/* Threshold Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-1">
                    {/* Absent Ceiling */}
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                          Absent Ceiling
                        </label>
                        <span id="lbl-absent-hm" className="text-[11px] font-mono font-bold text-rose-600">
                          {formatDurationHm(form.absentCeilingHours, { alwaysShowMinutes: true })}
                        </span>
                      </div>
                      <DurationHmInput
                        id="rule-absent-max"
                        value={form.absentCeilingHours}
                        onChange={(val) => setForm(prev => ({ ...prev, absentCeilingHours: Number(val) || 0 }))}
                        minMinutes={60}
                        maxMinutes={480}
                        disabled={!canEditRules}
                        accent="rose"
                        hoursAriaLabel="Absent Ceiling Hours"
                        minutesAriaLabel="Absent Ceiling Minutes"
                      />
                      <span className="text-[10px] text-slate-400 block">Less than this logged net duration is marked Absent.</span>
                    </div>

                    {/* Half Day Min */}
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                          Half Day Minimum
                        </label>
                        <span id="lbl-halfday-hm" className="text-[11px] font-mono font-bold text-amber-600">
                          {formatDurationHm(form.halfDayMinHours, { alwaysShowMinutes: true })}
                        </span>
                      </div>
                      <DurationHmInput
                        id="rule-halfday-min"
                        value={form.halfDayMinHours}
                        onChange={(val) => setForm(prev => ({ ...prev, halfDayMinHours: Number(val) || 0 }))}
                        minMinutes={120}
                        maxMinutes={480}
                        disabled={!canEditRules}
                        accent="amber"
                        hoursAriaLabel="Half Day Minimum Hours"
                        minutesAriaLabel="Half Day Minimum Minutes"
                      />
                      <span className="text-[10px] text-slate-400 block">Logged duration required to receive Half Day status.</span>
                    </div>

                    {/* Full Day Min */}
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                          Full Day Minimum
                        </label>
                        <span id="lbl-fullday-hm" className="text-[11px] font-mono font-bold text-emerald-600">
                          {formatDurationHm(form.fullDayMinHours, { alwaysShowMinutes: true })}
                        </span>
                      </div>
                      <DurationHmInput
                        id="rule-fullday-min"
                        value={form.fullDayMinHours}
                        onChange={(val) => setForm(prev => ({ ...prev, fullDayMinHours: Number(val) || 0 }))}
                        minMinutes={300}
                        maxMinutes={720}
                        disabled={!canEditRules}
                        accent="emerald"
                        hoursAriaLabel="Full Day Minimum Hours"
                        minutesAriaLabel="Full Day Minimum Minutes"
                      />
                      <span className="text-[10px] text-slate-400 block">Net duration required for full day attendance credit.</span>
                    </div>
                  </div>

                  {Number(form.halfDayMinHours) > Number(form.absentCeilingHours) && (
                    <div className="px-3 py-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/40 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2">
                      <i className="fa-solid fa-circle-info shrink-0"></i>
                      <span>
                        Because Half Day Minimum ({formatDurationHm(form.halfDayMinHours)}) is higher than Absent Ceiling ({formatDurationHm(form.absentCeilingHours)}), any duration under <strong>{formatDurationHm(effectiveAbsentHours)}</strong> is consistently marked Absent across Backend, Muster, ESS, and Simulator.
                      </span>
                    </div>
                  )}

                  {/* Per-Shift Duration Overrides (Option A) */}
                  {detectedShiftDurations.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <h4 className="text-xs font-extrabold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                            <i className="fa-solid fa-sliders text-red-500 text-[11px]"></i>
                            <span>Custom Thresholds by Shift Length</span>
                          </h4>
                          <p className="text-[10.5px] text-slate-400">
                            Auto-detected from Shift Division. Set custom rules for different hour shifts (e.g., 8h vs 9h); blank fields inherit defaults above.
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {detectedShiftDurations.map((item) => {
                          const entry = (form.shiftHourThresholds && form.shiftHourThresholds[item.key]) || {};
                          const hasCustom = Boolean(entry.absentCeilingHours || entry.halfDayMinHours || entry.fullDayMinHours);
                          return (
                            <div
                              key={item.key}
                              className={`p-3 rounded-xl border transition ${hasCustom
                                ? 'bg-red-50/40 dark:bg-red-950/15 border-red-200/80 dark:border-red-800/40'
                                : 'bg-slate-50/70 dark:bg-white/[0.02] border-slate-200/80 dark:border-white/10'
                                }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                  <span className="px-2 py-0.5 rounded-md bg-slate-900 dark:bg-white/10 text-white text-[11px] font-mono font-bold">
                                    {formatDurationHm(item.hours)} Shift
                                  </span>
                                  {item.shiftNames.length > 0 && (
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {item.shiftNames.join(', ')}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className={`text-[9.5px] font-bold uppercase px-2 py-0.5 rounded-full border ${hasCustom
                                    ? 'bg-red-100/80 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/40'
                                    : 'bg-white text-slate-500 border-slate-200 dark:bg-black/20 dark:text-slate-400 dark:border-white/10'
                                    }`}>
                                    {hasCustom ? 'Custom Rule' : 'Inheriting Default'}
                                  </span>
                                  {hasCustom && (
                                    <button
                                      type="button"
                                      onClick={() => clearShiftHourThreshold(item.key)}
                                      className="text-[10.5px] font-bold text-red-600 hover:text-red-700 underline cursor-pointer"
                                    >
                                      Reset
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                <div>
                                  <label className="text-[10px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-between mb-1">
                                    <span>Absent Ceiling (Hr : Min)</span>
                                    {!entry.absentCeilingHours && (
                                      <span className="text-[9.5px] font-mono font-normal text-slate-400">
                                        Def: {formatDurationHm(form.absentCeilingHours)}
                                      </span>
                                    )}
                                  </label>
                                  <DurationHmInput
                                    compact
                                    allowEmpty
                                    value={entry.absentCeilingHours ?? ''}
                                    defaultValue={form.absentCeilingHours}
                                    onChange={(val) => updateShiftHourThreshold(item.key, 'absentCeilingHours', val)}
                                    minMinutes={30}
                                    maxMinutes={Math.round(item.hours * 60)}
                                    disabled={!canEditRules}
                                    accent="rose"
                                    hoursAriaLabel={`${item.key}h Shift Absent Ceiling Hours`}
                                    minutesAriaLabel={`${item.key}h Shift Absent Ceiling Minutes`}
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-between mb-1">
                                    <span>Half Day Min (Hr : Min)</span>
                                    {!entry.halfDayMinHours && (
                                      <span className="text-[9.5px] font-mono font-normal text-slate-400">
                                        Def: {formatDurationHm(form.halfDayMinHours)}
                                      </span>
                                    )}
                                  </label>
                                  <DurationHmInput
                                    compact
                                    allowEmpty
                                    value={entry.halfDayMinHours ?? ''}
                                    defaultValue={form.halfDayMinHours}
                                    onChange={(val) => updateShiftHourThreshold(item.key, 'halfDayMinHours', val)}
                                    minMinutes={30}
                                    maxMinutes={Math.round(item.hours * 60)}
                                    disabled={!canEditRules}
                                    accent="amber"
                                    hoursAriaLabel={`${item.key}h Shift Half Day Minimum Hours`}
                                    minutesAriaLabel={`${item.key}h Shift Half Day Minimum Minutes`}
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-between mb-1">
                                    <span>Full Day Min (Hr : Min)</span>
                                    {!entry.fullDayMinHours && (
                                      <span className="text-[9.5px] font-mono font-normal text-slate-400">
                                        Def: {formatDurationHm(Math.min(Number(form.fullDayMinHours || 7.5), item.hours))}
                                      </span>
                                    )}
                                  </label>
                                  <DurationHmInput
                                    compact
                                    allowEmpty
                                    value={entry.fullDayMinHours ?? ''}
                                    defaultValue={Math.min(Number(form.fullDayMinHours || 7.5), item.hours)}
                                    onChange={(val) => updateShiftHourThreshold(item.key, 'fullDayMinHours', val)}
                                    minMinutes={60}
                                    maxMinutes={Math.round(item.hours * 60)}
                                    disabled={!canEditRules}
                                    accent="emerald"
                                    hoursAriaLabel={`${item.key}h Shift Full Day Minimum Hours`}
                                    minutesAriaLabel={`${item.key}h Shift Full Day Minimum Minutes`}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {canEditRules && (
                    <div className="flex items-center justify-end pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={handleSaveRules}
                        style={{
                          background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                          color: '#FFFFFF',
                          boxShadow: '0 4px 10px rgba(220, 38, 38, 0.25)'
                        }}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold hover:opacity-95 transition cursor-pointer"
                      >
                        <i className="fa-solid fa-floppy-disk text-[11px]"></i>
                        <span>Save Working Hours</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ACCORDION ROW 4: LATENESS PENALTY & SALARY DEDUCTIONS (LATE CUT) */}
            <div
              className="rounded-2xl bg-white dark:bg-honda-cardDark border border-slate-200/80 dark:border-white/10 shadow-sm transition-all overflow-hidden"
              id="rule-acc-card-4"
            >
              <div
                onClick={() => toggleAccordion(4)}
                className="p-4 sm:p-5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center shrink-0 shadow-2xs">
                    <i className="fa-solid fa-triangle-exclamation text-base"></i>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[13px] font-bold text-slate-900 dark:text-white">Lateness Penalty &amp; Attendance Deductions (Late Cut)</h3>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/40 font-mono">
                        Discipline
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      Combined Late (LT), Early Goer (EG) &amp; Single Punch (MP) occurrences per month before automated day deductions
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span
                    id="rule-acc-sum-4"
                    className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-200/80 dark:border-amber-800/40 hidden sm:inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-circle-check text-[9px]"></i>
                    <span id="rule-acc-sum-4-txt">
                      {form.enableLateDeduction ? `Active • ${form.tier1LateCount} LT/EG/MP = ${form.tier1DeductionDays} Day` : 'Disabled'}
                    </span>
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/5 flex items-center justify-center text-slate-400">
                    <i
                      id="rule-acc-chev-4"
                      className={`fa-solid fa-chevron-down text-xs transition-transform duration-300 ${openAccordions[4] ? 'rotate-180' : ''}`}
                    ></i>
                  </div>
                </div>
              </div>

              {openAccordions[4] && (
                <div id="rule-acc-body-4" className="p-5 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-3.5">
                  {/* Enable Late Cut Checkbox Row */}
                  <label
                    style={{
                      backgroundColor: '#FFF5F5',
                      border: '1px solid #FECACA'
                    }}
                    className="flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition"
                  >
                    <div>
                      <div style={{ color: '#991B1B' }} className="text-xs font-extrabold">
                        Enable Automated Day Deduction (LT + EG + Single Punch)
                      </div>
                      <div style={{ color: '#B91C1C' }} className="text-[11px] mt-0.5">
                        Counts any combination of Late (LT), Early Goer (EG) &amp; Single Punch (MP) in the month — e.g. 1 LT + 1 EG + 1 Single Punch = 3
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      id="rule-enable-latecut"
                      checked={Boolean(form.enableLateDeduction)}
                      onChange={(e) => setForm(prev => ({ ...prev, enableLateDeduction: e.target.checked }))}
                      className="w-4 h-4 rounded accent-red-600 cursor-pointer shrink-0"
                    />
                  </label>

                  {/* Tier 1: Moderate Lates */}
                  <div
                    style={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0'
                    }}
                    className={`p-4 rounded-xl space-y-3 transition ${!form.enableLateDeduction ? 'opacity-55' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-900">
                        Tier 1: Moderate Violations (LT + EG + Single Punch)
                      </span>
                      <span
                        style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                        className="px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold"
                      >
                        -{Number(form.tier1DeductionDays || 0).toFixed(1)} Day Cut
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Threshold (Total LT + EG + Single Punch)
                        </label>
                        <input
                          type="number"
                          id="rule-tier1-count"
                          min="1"
                          max="15"
                          placeholder="0"
                          value={form.tier1LateCount === 0 || form.tier1LateCount === '' || form.tier1LateCount == null ? '' : form.tier1LateCount}
                          onChange={(e) => setForm(prev => ({ ...prev, tier1LateCount: e.target.value === '' ? '' : (parseInt(e.target.value, 10) || 0) }))}
                          className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500/20"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Day Deduction (Days)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          id="rule-tier1-deduct"
                          min="0"
                          max="5"
                          placeholder="0"
                          value={form.tier1DeductionDays === 0 || form.tier1DeductionDays === '' || form.tier1DeductionDays == null ? '' : form.tier1DeductionDays}
                          onChange={(e) => setForm(prev => ({ ...prev, tier1DeductionDays: e.target.value === '' ? '' : (parseFloat(e.target.value) || 0) }))}
                          className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500/20"
                        />
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-500">
                      Rule: Any {form.tier1LateCount || 3} to {Math.max((form.tier2LateCount || 6) - 1, form.tier1LateCount || 3)} combined occurrences (LT, EG, or Single Punch) = {form.tier1DeductionDays || 0.5} day cut
                    </p>
                  </div>

                  {/* Tier 2: Chronic Violations */}
                  <div
                    style={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0'
                    }}
                    className={`p-4 rounded-xl space-y-3 transition ${!form.enableLateDeduction ? 'opacity-55' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-900">
                        Tier 2: Chronic Violations (LT + EG + Single Punch)
                      </span>
                      <span
                        style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                        className="px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold"
                      >
                        -{Number(form.tier2DeductionDays || 0).toFixed(1)} Day Cut
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Threshold (Total LT + EG + Single Punch)
                        </label>
                        <input
                          type="number"
                          id="rule-tier2-count"
                          min="2"
                          max="30"
                          placeholder="0"
                          value={form.tier2LateCount === 0 || form.tier2LateCount === '' || form.tier2LateCount == null ? '' : form.tier2LateCount}
                          onChange={(e) => setForm(prev => ({ ...prev, tier2LateCount: e.target.value === '' ? '' : (parseInt(e.target.value, 10) || 0) }))}
                          className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500/20"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Day Deduction (Days)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          id="rule-tier2-deduct"
                          min="0"
                          max="10"
                          placeholder="0"
                          value={form.tier2DeductionDays === 0 || form.tier2DeductionDays === '' || form.tier2DeductionDays == null ? '' : form.tier2DeductionDays}
                          onChange={(e) => setForm(prev => ({ ...prev, tier2DeductionDays: e.target.value === '' ? '' : (parseFloat(e.target.value) || 0) }))}
                          className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500/20"
                        />
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-500">
                      Rule: At {form.tier2LateCount || 6} combined occurrences (LT, EG, or Single Punch) = {Number(form.tier2DeductionDays || 1).toFixed(1)} day cut
                    </p>
                  </div>

                  {/* Multiplier Rule: Continues every X occurrences after Tier 2 */}
                  <div
                    style={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0'
                    }}
                    className={`p-4 rounded-xl space-y-3 transition ${!form.enableLateDeduction ? 'opacity-55' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-900">
                        Progressive Multiplier (After Tier 2)
                      </span>
                      <span
                        style={{ backgroundColor: '#FEF3C7', color: '#92400E' }}
                        className="px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold"
                      >
                        +{Number(form.lateMultiplierDeductionDays ?? 0.5).toFixed(1)}d / {form.lateMultiplierStep || 3} counts
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Multiplier X (Every X extra LT + EG + MP)
                        </label>
                        <input
                          type="number"
                          id="rule-late-mult-step"
                          min="0"
                          max="30"
                          placeholder="3"
                          value={form.lateMultiplierStep === '' || form.lateMultiplierStep == null ? '' : form.lateMultiplierStep}
                          onChange={(e) => setForm(prev => ({ ...prev, lateMultiplierStep: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                          className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500/20"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Additional Deduction per X (Days)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          id="rule-late-mult-days"
                          min="0"
                          max="10"
                          placeholder="0.5"
                          value={form.lateMultiplierDeductionDays === '' || form.lateMultiplierDeductionDays == null ? '' : form.lateMultiplierDeductionDays}
                          onChange={(e) => setForm(prev => ({ ...prev, lateMultiplierDeductionDays: e.target.value === '' ? '' : (parseFloat(e.target.value) || 0) }))}
                          className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500/20"
                        />
                      </div>
                    </div>

                    {(() => {
                      const t2 = Number(form.tier2LateCount) || 6;
                      const t2d = Number(form.tier2DeductionDays) || 1;
                      const x = Math.max(0, parseInt(form.lateMultiplierStep, 10) || 0);
                      const d = Number(form.lateMultiplierDeductionDays ?? 0.5);
                      return (
                        <p className="text-[11px] text-slate-500 font-mono">
                          {x > 0
                            ? `Example: ${t2} → ${t2d.toFixed(1)}d, ${t2 + x} → ${(t2d + d).toFixed(1)}d, ${t2 + x * 2} → ${(t2d + d * 2).toFixed(1)}d, ${t2 + x * 3} → ${(t2d + d * 3).toFixed(1)}d…`
                            : 'Set X to 0 to disable progressive deductions beyond Tier 2.'}
                        </p>
                      );
                    })()}
                  </div>

                  {/* Paid Days Formula Info */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-1">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      NET DAYS FORMULA
                    </div>
                    <div className="text-xs font-mono font-bold text-slate-800 dark:text-slate-100">
                      Total Net Days = Present + (0.5 &times; SE) - LateCut
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                      Where LateCut is deducted automatically from combined Late (LT), Early Goer (EG) &amp; Single Punch (MP) occurrences.
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* ACCORDION ROW 5: ABSENT TO WEEKLY OFF CONVERSION (AUTO-WO RULE) */}
            <div
              className="rounded-2xl bg-white dark:bg-honda-cardDark border border-slate-200/80 dark:border-white/10 shadow-sm transition-all overflow-hidden"
              id="rule-acc-card-5"
            >
              <div
                onClick={() => toggleAccordion(5)}
                className="p-4 sm:p-5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center shrink-0 shadow-2xs">
                    <i className="fa-solid fa-calendar-check text-base"></i>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[13px] font-bold text-slate-900 dark:text-white">
                        Absent to Weekly Off Conversion (Auto-WO Rule)
                      </h3>
                      <span
                        id="label-absent-to-wo-badge"
                        className="ml-1.5 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                      >
                        {form.absentToWoCount} Days
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/40 font-mono">
                        Leave Relief
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      Convert qualifying unexcused absences into regularized Weekly Offs
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div onClick={(e) => e.stopPropagation()}>
                    <YesNoPill
                      value={Boolean(form.enableAbsentToWo)}
                      onChange={(checked) => setForm(prev => ({ ...prev, enableAbsentToWo: checked }))}
                      yesLabel="ON"
                      noLabel="OFF"
                      disabled={!canEditRules}
                      title="Enable or disable Absent to Weekly Off Conversion"
                    />
                  </div>
                  <span
                    id="rule-acc-sum-5"
                    className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-200/80 dark:border-amber-800/40 hidden sm:inline-flex items-center gap-1.5"
                  >
                    <i className={`fa-solid ${form.enableAbsentToWo ? 'fa-circle-check text-emerald-600' : 'fa-circle-xmark text-red-600'} text-[9px]`}></i>
                    <span id="rule-acc-sum-5-txt">
                      {form.enableAbsentToWo ? 'Auto-Convert Active' : 'Disabled'}
                    </span>
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/5 flex items-center justify-center text-slate-400">
                    <i
                      id="rule-acc-chev-5"
                      className={`fa-solid fa-chevron-down text-xs transition-transform duration-300 ${openAccordions[5] ? 'rotate-180' : ''}`}
                    ></i>
                  </div>
                </div>
              </div>

              {openAccordions[5] && (
                <div id="rule-acc-body-5" className="p-5 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-4">
                  {/* WO Cap Mode: Fixed Cap vs Match Sundays in Month (4/5 auto) */}
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Monthly WO Cap Mode
                      </div>
                      <div className="text-[10.5px] text-slate-500">
                        {form.woCapMode === 'matchSundays'
                          ? 'Auto-sets cap to the number of Sundays in each month (4 Sundays = 4 WO, 5 Sundays = 5 WO)'
                          : 'Uses the fixed maximum number of WOs entered below every month'}
                      </div>
                    </div>
                    <div className="inline-flex items-center gap-1 rounded-lg p-0.5 bg-slate-200/70 dark:bg-white/10 shrink-0">
                      <button
                        type="button"
                        disabled={!canEditRules}
                        onClick={() => setForm(prev => ({ ...prev, woCapMode: 'fixed' }))}
                        style={
                          (form.woCapMode || 'fixed') === 'fixed'
                            ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                            : { backgroundColor: 'transparent', color: '#475569' }
                        }
                        className="px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer whitespace-nowrap"
                      >
                        Fixed Cap
                      </button>
                      <button
                        type="button"
                        disabled={!canEditRules}
                        onClick={() => setForm(prev => ({ ...prev, woCapMode: 'matchSundays' }))}
                        style={
                          form.woCapMode === 'matchSundays'
                            ? { backgroundColor: '#16A34A', color: '#FFFFFF' }
                            : { backgroundColor: 'transparent', color: '#475569' }
                        }
                        className="px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer whitespace-nowrap"
                      >
                        Match Sundays (4/5)
                      </button>
                    </div>
                  </div>

                  {/* LA (Leave Adjustment) compact single-line strip */}
                  <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/40 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                        LA — Leave Adjustment (Max 1 Day / Month)
                      </div>
                      <div className="text-[10.5px] text-emerald-700/90 dark:text-emerald-300/80">
                        Applies <strong>+1 LA</strong> on an extra Absent only after <strong>3 months + month-end roundup</strong> and once all monthly <strong>WO</strong>s are exhausted.
                      </div>
                    </div>
                    <YesNoPill
                      value={form.enableLeaveAdjustment !== false}
                      onChange={(checked) => setForm(prev => ({ ...prev, enableLeaveAdjustment: checked }))}
                      yesLabel="ON"
                      noLabel="OFF"
                      disabled={!canEditRules}
                      title="Enable or disable automatic +1 LA (Leave Adjustment)"
                    />
                  </div>

                  {/* Preset Buttons & Stepper */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Maximum Allowed Converted Days Per Month
                      </label>
                      <span className="text-xs font-mono font-extrabold text-emerald-600">
                        {form.absentToWoCount} Days
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-400 font-medium">Quick Presets:</span>
                      {[2, 4, 5, 6, 8].map(d => (
                        <button
                          key={d}
                          type="button"
                          id={`btn-awo-preset-${d}`}
                          onClick={() => setForm(prev => ({ ...prev, absentToWoCount: d }))}
                          className={`px-3 py-1 rounded-lg text-xs font-bold border transition ${form.absentToWoCount === d
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                            : 'bg-white dark:bg-white/5 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:bg-slate-100'
                            }`}
                        >
                          {d} Days
                        </button>
                      ))}
                      <div className="ml-auto flex items-center gap-2">
                        <input
                          type="number"
                          id="rule-absent-to-wo-count"
                          min="1"
                          max="12"
                          placeholder="0"
                          value={form.absentToWoCount === 0 || form.absentToWoCount === '' || form.absentToWoCount == null ? '' : form.absentToWoCount}
                          onChange={(e) => setForm(prev => ({ ...prev, absentToWoCount: e.target.value === '' ? '' : (parseInt(e.target.value, 10) || 0) }))}
                          className="w-16 bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg px-2 py-1 text-xs font-mono font-bold text-center text-slate-800 dark:text-slate-200"
                        />
                        <span className="text-xs text-slate-400">Days</span>
                      </div>
                    </div>
                  </div>

                  {/* Live Benefited Staff Summary */}
                  <div className="p-3.5 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-800/40 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <i className="fa-solid fa-user-shield text-emerald-600 dark:text-emerald-400 text-xs"></i>
                      <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                        Roster Staff Benefited:
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        id="absent-to-wo-live-count"
                        className="px-2 py-0.5 rounded-full text-xs font-mono font-extrabold bg-emerald-600 text-white shadow-2xs"
                      >
                        {benefitedStaffCount}
                      </span>
                      <span className="text-[10px] text-slate-500 font-medium">
                        staff (<span id="absent-to-wo-live-days" className="font-bold text-emerald-700 dark:text-emerald-400">{recoveredDaysCount}</span> absents converted to WO)
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* ACCORDION ROW 6: NEW JOINER POLICY & ONBOARDING WINDOW */}
            <div
              className="rounded-2xl bg-white dark:bg-honda-cardDark border border-slate-200/80 dark:border-white/10 shadow-sm transition-all overflow-hidden"
              id="rule-acc-card-6"
            >
              <div
                onClick={() => toggleAccordion(6)}
                className="p-4 sm:p-5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center shrink-0 shadow-2xs">
                    <i className="fa-solid fa-sparkles text-base"></i>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[13px] font-bold text-slate-900 dark:text-white">
                        New Joiner Policy &amp; Onboarding Window
                      </h3>
                      <span
                        id="label-newjoiner-duration-badge"
                        className="ml-1.5 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                      >
                        {form.newJoinerDays} Days
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/40 font-mono">
                        Onboarding
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      Leniency window for newly hired staff before strict late cut application
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span
                    id="rule-acc-sum-6"
                    className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-200/80 dark:border-amber-800/40 hidden sm:inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-circle-check text-[9px]"></i>
                    <span id="rule-acc-sum-6-txt">{form.newJoinerDays} Days Window</span>
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/5 flex items-center justify-center text-slate-400">
                    <i
                      id="rule-acc-chev-6"
                      className={`fa-solid fa-chevron-down text-xs transition-transform duration-300 ${openAccordions[6] ? 'rotate-180' : ''}`}
                    ></i>
                  </div>
                </div>
              </div>

              {openAccordions[6] && (
                <div id="rule-acc-body-6" className="p-5 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-4">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Probation / Onboarding Grace Window (Days from Joining)
                      </label>
                      <span className="text-xs font-mono font-extrabold text-amber-600">
                        {form.newJoinerDays} Days
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-400 font-medium">Quick Presets:</span>
                      {[7, 15, 30, 60, 90].map(d => (
                        <button
                          key={d}
                          type="button"
                          id={`btn-nj-preset-${d}`}
                          onClick={() => setForm(prev => ({ ...prev, newJoinerDays: d }))}
                          className={`px-3 py-1 rounded-lg text-xs font-bold border transition ${form.newJoinerDays === d
                            ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                            : 'bg-white dark:bg-white/5 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:bg-slate-100'
                            }`}
                        >
                          {d} Days
                        </button>
                      ))}
                      <div className="ml-auto flex items-center gap-2">
                        <input
                          type="number"
                          id="rule-newjoiner-days"
                          min="1"
                          max="180"
                          placeholder="0"
                          value={form.newJoinerDays === 0 || form.newJoinerDays === '' || form.newJoinerDays == null ? '' : form.newJoinerDays}
                          onChange={(e) => setForm(prev => ({ ...prev, newJoinerDays: e.target.value === '' ? '' : (parseInt(e.target.value, 10) || 0) }))}
                          className="w-16 bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg px-2 py-1 text-xs font-mono font-bold text-center text-slate-800 dark:text-slate-200"
                        />
                        <span className="text-xs text-slate-400">Days</span>
                      </div>
                    </div>
                  </div>

                  {/* Live Qualifying Staff Summary */}
                  <div className="p-3.5 rounded-xl bg-cyan-50/50 dark:bg-cyan-950/20 border border-cyan-200/60 dark:border-cyan-800/40 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <i className="fa-solid fa-user-check text-cyan-600 dark:text-cyan-400 text-xs"></i>
                      <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                        Qualifying Staff on Current Roster:
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        id="nj-live-qualifying-count"
                        className="px-2 py-0.5 rounded-full text-xs font-mono font-extrabold bg-cyan-600 text-white shadow-2xs"
                      >
                        {qualifyingNewJoinersCount}
                      </span>
                      <span className="text-[10px] text-slate-500 font-medium">staff</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* ACCORDION ROW 8: INTERACTIVE BIOMETRIC PUNCH SIMULATOR & POLICY SANDBOX */}
            <div
              className="rounded-2xl bg-white dark:bg-honda-cardDark border border-slate-200/80 dark:border-white/10 shadow-sm transition-all overflow-hidden"
              id="rule-acc-card-8"
            >
              <div
                onClick={() => toggleAccordion(8)}
                className="p-4 sm:p-5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center justify-center shrink-0 shadow-2xs">
                    <i className="fa-solid fa-flask-vial text-base"></i>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[13px] font-bold text-slate-900 dark:text-white">
                        Interactive Biometric Punch Simulator &amp; Policy Sandbox
                      </h3>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/40 font-mono">
                        Sandbox
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">
                      Live evaluation of arrival, departure, day status, and overtime
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span
                    id="rule-acc-sum-8"
                    className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-200/80 dark:border-amber-800/40 hidden sm:inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-circle-check text-[9px]"></i>
                    <span id="rule-acc-sum-8-txt">Live Sandbox Active</span>
                  </span>
                  <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/5 flex items-center justify-center text-slate-400">
                    <i
                      id="rule-acc-chev-8"
                      className={`fa-solid fa-chevron-down text-xs transition-transform duration-300 ${openAccordions[8] ? 'rotate-180' : ''}`}
                    ></i>
                  </div>
                </div>
              </div>

              {openAccordions[8] && (
                <div id="rule-acc-body-8" className="p-5 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-4">
                  {/* Up to 3 Shifts Configuration for Multi-Shift Logic Testing */}
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wide">
                        Test Shifts ({simShifts.length}/3)
                      </span>
                      {simShifts.length < 3 && (
                        <button
                          type="button"
                          onClick={handleAddSimShift}
                          className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[10.5px] font-bold cursor-pointer transition inline-flex items-center gap-1"
                        >
                          <i className="fa-solid fa-plus text-[9px]"></i>
                          <span>Add Shift</span>
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {simShifts.map((s, idx) => (
                        <div key={idx} className="flex items-center gap-1.5 bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg px-2 py-1.5">
                          <span className="text-[10px] font-black text-red-600 shrink-0">#{idx + 1}</span>
                          <input
                            type="time"
                            value={s.start}
                            onChange={(e) => handleUpdateSimShift(idx, 'start', e.target.value)}
                            className="w-full bg-transparent text-[11px] font-mono font-bold text-slate-900 dark:text-white focus:outline-none"
                          />
                          <span className="text-[10px] text-slate-400">–</span>
                          <input
                            type="time"
                            value={s.end}
                            onChange={(e) => handleUpdateSimShift(idx, 'end', e.target.value)}
                            className="w-full bg-transparent text-[11px] font-mono font-bold text-slate-900 dark:text-white focus:outline-none"
                          />
                          {simShifts.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSimShift(idx)}
                              className="text-slate-400 hover:text-red-600 px-1 cursor-pointer"
                              title="Remove Shift"
                            >
                              <i className="fa-solid fa-xmark text-[10px]"></i>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Sandbox Inputs with Clock Model Theme */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Test Check-In Time
                      </label>
                      <div
                        className="relative flex items-center group cursor-pointer"
                        onClick={() => openClockPickerModal('simInTime', 'Test Check-In Time')}
                      >
                        <div className="w-full bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-2.5 py-1.5 flex items-center justify-between group-hover:border-indigo-500 transition shadow-2xs">
                          <span id="display-sim-in-time" className="text-xs font-mono font-bold text-slate-900 dark:text-white">
                            {formatTime12(simInTime)}
                          </span>
                          <input type="hidden" id="sim-in-time" value={simInTime || "09:34"} />
                          <i className="fa-solid fa-clock text-[11px] text-indigo-500 group-hover:scale-110 transition-transform"></i>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Test Check-Out Time
                      </label>
                      <div
                        className="relative flex items-center group cursor-pointer"
                        onClick={() => openClockPickerModal('simOutTime', 'Test Check-Out Time')}
                      >
                        <div className="w-full bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-2.5 py-1.5 flex items-center justify-between group-hover:border-indigo-500 transition shadow-2xs">
                          <span id="display-sim-out-time" className="text-xs font-mono font-bold text-slate-900 dark:text-white">
                            {formatTime12(simOutTime)}
                          </span>
                          <input type="hidden" id="sim-out-time" value={simOutTime || "18:30"} />
                          <i className="fa-solid fa-clock text-[11px] text-indigo-500 group-hover:scale-110 transition-transform"></i>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Live Reactive Evaluation Result */}
                  <div className="space-y-2 pt-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Simulator Outcome
                    </div>

                    {/* Arrival Verdict */}
                    <div className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-black/30 border border-slate-200/80 dark:border-white/10 text-xs">
                      <span className="text-slate-500 font-medium">Arrival Punch:</span>
                      <span id="sim-verdict-in" className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${simOutcome.inVerdict.className}`}>
                        {simOutcome.inVerdict.text}
                      </span>
                    </div>

                    {/* Departure Verdict */}
                    <div className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-black/30 border border-slate-200/80 dark:border-white/10 text-xs">
                      <span className="text-slate-500 font-medium">Departure Punch:</span>
                      <span id="sim-verdict-out" className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${simOutcome.outVerdict.className}`}>
                        {simOutcome.outVerdict.text}
                      </span>
                    </div>

                    {/* Duration & Day Status */}
                    <div className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-black/30 border border-slate-200/80 dark:border-white/10 text-xs">
                      <span className="text-slate-500 font-medium">Day Classification:</span>
                      <span id="sim-verdict-day" className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${simOutcome.dayVerdict.className}`}>
                        {simOutcome.dayVerdict.text}
                      </span>
                    </div>

                    {/* Overtime Verdict */}
                    <div className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-black/30 border border-slate-200/80 dark:border-white/10 text-xs">
                      <span className="text-slate-500 font-medium">Overtime:</span>
                      <span id="sim-verdict-ot" className={`px-2 py-0.5 rounded text-[10.5px] font-mono font-bold ${simOutcome.otVerdict.className}`}>
                        {simOutcome.otVerdict.text}
                      </span>
                    </div>

                    {/* Comparative Analysis Box */}
                    <div
                      id="sim-comparison"
                      className="p-2.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/60 dark:border-indigo-800/40 text-[11px] text-indigo-900 dark:text-indigo-200 font-medium leading-relaxed"
                    >
                      <i className="fa-solid fa-wand-magic-sparkles text-indigo-600 mr-1"></i>
                      <strong>Grace Impact:</strong> {simOutcome.comparison}
                    </div>
                  </div>
                </div>
              )}
            </div>

          </div>
        </div>
      </div>

      {/* ================= COUTURE ANALOG CLOCK MODEL & TIME PICKER MODAL ================= */}
      {clockModalOpen && (
        <ModalPortal>
        <div
          id="clockPickerModal"
          style={{ zIndex: 9999 }}
          className="fixed inset-0 flex items-center justify-center p-4 animate-fade-in"
          onMouseUp={onDialMouseUp}
          onTouchEnd={onDialMouseUp}
        >
          {/* Frosted Backdrop */}
          <div
            onClick={closeClockPickerModal}
            className="absolute inset-0 bg-slate-950/50 backdrop-blur-md"
          ></div>

          {/* Modal Card (Double-Bezel Spotlight Prism) */}
          <div className="relative w-full max-w-sm rounded-[28px] p-px bg-gradient-to-b from-slate-200 to-slate-400 dark:from-white/20 dark:to-white/5 shadow-2xl z-10">
            <div className="rounded-[calc(1.75rem-1px)] p-6 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-2xl text-slate-900 dark:text-white flex flex-col items-center">

              {/* Modal Header */}
              <div className="w-full flex items-center justify-between border-b border-slate-100 dark:border-white/10 pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center text-xs">
                    <i className="fa-regular fa-clock"></i>
                  </span>
                  <span id="clockModalTitle" className="text-xs font-bold text-slate-900 dark:text-white tracking-tight">
                    {clockModalTitle}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={closeClockPickerModal}
                  className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center transition cursor-pointer"
                >
                  <i className="fa-solid fa-xmark text-xs"></i>
                </button>
              </div>

              {/* Digital Readout Display & AM/PM Segments */}
              <div className="flex items-center justify-center gap-3 mb-4">
                {/* Stepper & Digital Numerals */}
                <div className="flex items-center bg-slate-100/90 dark:bg-black/30 p-1.5 rounded-2xl ring-1 ring-slate-200/80 dark:ring-white/10 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => nudgeClock(-1)}
                    className="w-7 h-8 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-white dark:hover:bg-white/10 flex items-center justify-center transition cursor-pointer"
                    title="Decrement"
                  >
                    <i className="fa-solid fa-minus text-[10px]"></i>
                  </button>

                  <button
                    type="button"
                    id="clockBtnHour"
                    onClick={() => setClockMode('hour')}
                    className={`px-3 py-1 rounded-xl font-mono text-2xl font-black transition-all duration-200 cursor-pointer ${clockMode === 'hour'
                      ? 'bg-slate-950 text-white shadow-md ring-2 ring-slate-900/20'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200/60'
                      }`}
                    title="Click to adjust hour"
                  >
                    {String(clockHour).padStart(2, '0')}
                  </button>

                  <span className="font-mono text-xl font-extrabold text-slate-400 px-1 select-none animate-pulse">:</span>

                  <button
                    type="button"
                    id="clockBtnMinute"
                    onClick={() => setClockMode('minute')}
                    className={`px-3 py-1 rounded-xl font-mono text-2xl font-black transition-all duration-200 cursor-pointer ${clockMode === 'minute'
                      ? 'bg-indigo-600 text-white shadow-md ring-2 ring-indigo-500/30'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200/60'
                      }`}
                    title="Click to adjust minute"
                  >
                    {String(clockMinute).padStart(2, '0')}
                  </button>

                  <button
                    type="button"
                    onClick={() => nudgeClock(1)}
                    className="w-7 h-8 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-white dark:hover:bg-white/10 flex items-center justify-center transition cursor-pointer"
                    title="Increment"
                  >
                    <i className="fa-solid fa-plus text-[10px]"></i>
                  </button>
                </div>

                {/* AM / PM Switcher */}
                <div className="flex flex-col bg-slate-100/90 dark:bg-black/30 p-1 rounded-xl ring-1 ring-slate-200/80 dark:ring-white/10 gap-1 text-[11px] font-bold">
                  <button
                    type="button"
                    id="clockBtnAM"
                    onClick={() => setClockPeriod('AM')}
                    className={`px-2.5 py-1 rounded-lg transition-all duration-200 font-bold cursor-pointer ${clockPeriod === 'AM'
                      ? 'bg-slate-950 text-white shadow-2xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                  >
                    AM
                  </button>
                  <button
                    type="button"
                    id="clockBtnPM"
                    onClick={() => setClockPeriod('PM')}
                    className={`px-2.5 py-1 rounded-lg transition-all duration-200 font-bold cursor-pointer ${clockPeriod === 'PM'
                      ? 'bg-slate-950 text-white shadow-2xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                  >
                    PM
                  </button>
                </div>
              </div>

              {/* Mode Indicator Subline */}
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <i className="fa-solid fa-clock text-[10px] text-amber-500"></i>
                <span id="clockModeLabel">
                  {clockMode === 'hour'
                    ? 'Select Hour'
                    : 'Adjusting Minute • Click numeral or drag on dial (00–59)'}
                </span>
              </div>

              {/* Interactive Analog Clock Face Dial (250px x 250px) */}
              <div
                ref={clockDialRef}
                id="clockFaceDial"
                onMouseDown={onDialMouseDown}
                onMouseMove={onDialMouseMove}
                onTouchStart={onDialMouseDown}
                onTouchMove={onDialMouseMove}
                className="relative w-[250px] h-[250px] rounded-full bg-gradient-to-b from-slate-50 via-white to-slate-100 dark:from-slate-900 dark:via-slate-800 dark:to-slate-900 border-4 border-slate-200/90 dark:border-white/10 shadow-[inset_0_2px_8px_rgba(15,23,42,0.06),0_12px_28px_-8px_rgba(15,23,42,0.12)] flex items-center justify-center select-none cursor-pointer"
              >
                {/* 60 Precision Horological Ticks SVG */}
                <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 250 250">
                  {Array.from({ length: 60 }).map((_, i) => {
                    const angleDeg = i * 6;
                    const rad = (angleDeg - 90) * (Math.PI / 180);
                    const isMajor = i % 5 === 0;
                    const r1 = 118;
                    const r2 = isMajor ? 108 : 113;
                    const x1 = (125 + r1 * Math.cos(rad)).toFixed(1);
                    const y1 = (125 + r1 * Math.sin(rad)).toFixed(1);
                    const x2 = (125 + r2 * Math.cos(rad)).toFixed(1);
                    const y2 = (125 + r2 * Math.sin(rad)).toFixed(1);
                    return (
                      <line
                        key={i}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={isMajor ? '#475569' : '#cbd5e1'}
                        strokeWidth={isMajor ? '2' : '1'}
                        strokeLinecap="round"
                      />
                    );
                  })}
                </svg>

                {/* Dial Numerals */}
                <div id="clockDialNumbers" className="absolute inset-0 pointer-events-auto">
                  {clockMode === 'hour'
                    ? Array.from({ length: 12 }, (_, idx) => idx + 1).map((i) => {
                      const angleDeg = i * 30;
                      const rad = (angleDeg - 90) * (Math.PI / 180);
                      const R = 90;
                      const x = 125 + R * Math.cos(rad);
                      const y = 125 + R * Math.sin(rad);
                      const isSelected = i === clockHour;
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectClockHour(i);
                          }}
                          style={{
                            left: `${x}px`,
                            top: `${y}px`,
                            transform: 'translate(-50%, -50%)'
                          }}
                          className={`absolute w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-all duration-200 cursor-pointer ${isSelected
                            ? 'bg-slate-950 text-white font-extrabold shadow-md ring-2 ring-slate-900/20 scale-110 z-10'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/90 dark:hover:bg-white/10 hover:text-slate-950'
                            }`}
                        >
                          {i}
                        </button>
                      );
                    })
                    : Array.from({ length: 12 }, (_, idx) => idx * 5).map((i) => {
                      const angleDeg = i * 6;
                      const rad = (angleDeg - 90) * (Math.PI / 180);
                      const R = 90;
                      const x = 125 + R * Math.cos(rad);
                      const y = 125 + R * Math.sin(rad);
                      const isSelected = i === Math.round(clockMinute / 5) * 5;
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectClockMinute(i);
                          }}
                          style={{
                            left: `${x}px`,
                            top: `${y}px`,
                            transform: 'translate(-50%, -50%)'
                          }}
                          className={`absolute w-8 h-8 rounded-full flex items-center justify-center font-mono text-xs font-bold transition-all duration-200 cursor-pointer ${isSelected
                            ? 'bg-indigo-600 text-white font-extrabold shadow-md ring-2 ring-indigo-500/30 scale-110 z-10'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-indigo-50 dark:hover:bg-white/10 hover:text-indigo-700'
                            }`}
                        >
                          {String(i).padStart(2, '0')}
                        </button>
                      );
                    })}
                </div>

                {/* Hour Hand (Authentic Horological Baton Hand) */}
                <div
                  id="clockHourHand"
                  className="absolute left-1/2 top-1/2 pointer-events-none transition-transform duration-200 ease-out z-10"
                  style={{ width: 0, height: 0, transform: `rotate(${hourDeg}deg)` }}
                >
                  <div
                    id="clockHourHandBody"
                    style={{
                      position: 'absolute',
                      left: '-2.5px',
                      bottom: '-10px',
                      width: '5px',
                      height: '66px',
                      borderRadius: '3px 3px 1.5px 1.5px',
                      background: clockMode === 'hour' ? '#0f172a' : '#64748b',
                      boxShadow: clockMode === 'hour' ? '0 0 10px rgba(15, 23, 42, 0.4)' : 'none'
                    }}
                    className="transition-colors duration-200"
                  ></div>
                </div>

                {/* Minute Hand (Authentic Needle Hand) */}
                <div
                  id="clockMinuteHand"
                  className="absolute left-1/2 top-1/2 pointer-events-none transition-transform duration-200 ease-out z-15"
                  style={{ width: 0, height: 0, transform: `rotate(${minuteDeg}deg)` }}
                >
                  <div
                    id="clockMinuteHandBody"
                    style={{
                      position: 'absolute',
                      left: '-1.5px',
                      bottom: '-14px',
                      width: '3px',
                      height: '102px',
                      borderRadius: '2px 2px 1px 1px',
                      background: clockMode === 'minute' ? '#4f46e5' : '#94a3b8',
                      boxShadow: clockMode === 'minute' ? '0 0 10px rgba(79, 70, 229, 0.5)' : 'none'
                    }}
                    className="transition-colors duration-200"
                  ></div>
                  <div
                    style={{
                      position: 'absolute',
                      left: '-4px',
                      bottom: '-16px',
                      width: '8px',
                      height: '8px',
                      borderRadius: '9999px',
                      border: '2px solid #4f46e5'
                    }}
                  ></div>
                </div>

                {/* Center Pivot Pin (Luxury Metallic Cap) */}
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-slate-900 ring-2 ring-white shadow-md z-20 flex items-center justify-center pointer-events-none">
                  <div className="w-1.5 h-1.5 rounded-full bg-amber-400"></div>
                </div>
              </div>

              {/* Quick Preset Pills */}
              <div className="w-full mt-5 pt-3 border-t border-slate-100 dark:border-white/10">
                <div className="text-[10px] font-semibold text-slate-400 mb-1.5 flex items-center gap-1">
                  <i className="fa-solid fa-bolt text-[9px] text-amber-500"></i>
                  <span>Presets:</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: '09:00 AM', val: '09:00' },
                    { label: '09:30 AM', val: '09:30' },
                    { label: '10:00 AM', val: '10:00' },
                    { label: '06:00 PM', val: '18:00' },
                    { label: '06:30 PM', val: '18:30' },
                    { label: '07:00 PM', val: '19:00' }
                  ].map(p => (
                    <button
                      key={p.val}
                      type="button"
                      onClick={() => setClockPreset(p.val)}
                      className="px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-bold bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300 transition cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Modal Actions */}
              <div className="w-full flex items-center justify-between gap-2.5 mt-5 pt-3 border-t border-slate-100 dark:border-white/10">
                <button
                  type="button"
                  onClick={closeClockPickerModal}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={applyClockPickerTime}
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-slate-950 hover:bg-rose-600 text-white shadow-lg shadow-slate-950/20 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-check text-[11px]"></i>
                  <span>Set Time</span>
                </button>
              </div>

            </div>
          </div>
        </div>
        </ModalPortal>
      )}

    </div>
  );
}
