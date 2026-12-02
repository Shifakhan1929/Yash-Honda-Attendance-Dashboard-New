// Executive Multi-Facility Day-Wise Register matching dashboard-v1.html lines 2828-3195
// and strictly matching the authentic Day wise UI layout.

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { usePreferences } from '../context/PreferencesContext';
import { useRules } from '../context/RulesContext';
import { useModal } from '../context/ModalContext';
import { MONTHS, CURRENT_YEAR } from '../utils/constants';
import { getCalendarDaysInfo, isEmployeeNewJoiner, getIstCurrentDate, isFutureDate, isPreJoiningDate } from '../utils/dateHelpers';

const METRIC_TEMPLATES = [
  {
    key: 'PRESENT',
    label: 'Present',
    color: 'text-emerald-700 dark:text-emerald-300',
    badgeBg: 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-800/40',
    dotColor: 'bg-emerald-500'
  },
  {
    key: 'ABSENT',
    label: 'Absents',
    color: 'text-rose-700 dark:text-rose-300',
    badgeBg: 'bg-rose-50 dark:bg-rose-950/40 border border-rose-200/60 dark:border-rose-800/40',
    dotColor: 'bg-rose-500'
  },
  {
    key: 'LATE',
    label: 'Lates',
    color: 'text-amber-700 dark:text-amber-300',
    badgeBg: 'bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/40',
    dotColor: 'bg-amber-500'
  },
  {
    key: 'MISSING',
    label: 'Missing Punch',
    color: 'text-indigo-700 dark:text-indigo-300',
    badgeBg: 'bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-800/40',
    dotColor: 'bg-indigo-500'
  },
  {
    key: 'EARLY',
    label: 'Early Goers',
    color: 'text-orange-700 dark:text-orange-300',
    badgeBg: 'bg-orange-50 dark:bg-orange-950/40 border border-orange-200/60 dark:border-orange-800/40',
    dotColor: 'bg-orange-500'
  },
  {
    key: 'HALF_DAY',
    label: 'Half Day',
    color: 'text-blue-700 dark:text-blue-300',
    badgeBg: 'bg-blue-50 dark:bg-blue-950/40 border border-blue-200/60 dark:border-blue-800/40',
    dotColor: 'bg-blue-500'
  },
  {
    key: 'LEAVE',
    label: 'Leave',
    color: 'text-purple-700 dark:text-purple-300',
    badgeBg: 'bg-purple-50 dark:bg-purple-950/40 border border-purple-200/60 dark:border-purple-800/40',
    dotColor: 'bg-purple-500'
  },
  {
    key: 'NEWLY',
    label: 'Newly Joined',
    color: 'text-cyan-700 dark:text-cyan-300',
    badgeBg: 'bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200/60 dark:border-cyan-800/40',
    dotColor: 'bg-cyan-500'
  },
  {
    key: 'OT',
    label: 'Overtime (staff)',
    color: 'text-sky-700 dark:text-sky-300',
    badgeBg: 'bg-sky-50 dark:bg-sky-950/40 border border-sky-200/60 dark:border-sky-800/40',
    dotColor: 'bg-sky-500'
  },
  {
    key: 'TERMINATED',
    label: 'Left / Terminated',
    color: 'text-red-700 dark:text-red-300',
    badgeBg: 'bg-red-50 dark:bg-red-950/40 border border-red-200/60 dark:border-red-800/40',
    dotColor: 'bg-red-600'
  }
];

// Shared empty result so day lookups never allocate.
const EMPTY_METRIC_SET = new Set();
const METRIC_KEYS = METRIC_TEMPLATES.map(m => m.key);

const LOC_LABELS = {
  'RW': 'Redwing',
  'BW': 'Bigwing',
  'WS': 'Wadki',
  'SM': 'Phursungi',
  'SDG': 'Saswad',
  'ALL': 'All Locations (Corporate)',
  'Main Facility': 'Bigwing',
  'Service Red Wing': 'Redwing',
  'Hadapsar Sales Showroom Red Wing': 'Redwing',
  'Service Big Wing': 'Bigwing',
  'Krome Mall Sales Showroom': 'Bigwing',
  'Fursungi': 'Phursungi',
  'Red Wing': 'Redwing',
  'Big Wing': 'Bigwing',
  'Workshop': 'Wadki',
  'Pune Main': 'Bigwing',
  'Sangvi': 'Saswad',
  'Bigwing': 'Bigwing',
  'Phursungi': 'Phursungi',
  'Redwing': 'Redwing',
  'Wadki': 'Wadki',
  'Saswad': 'Saswad',
  'Urlikanchan': 'Urlikanchan',
  'BT Gowde': 'BT Gowde',
  'Sasangenagar': 'Sasangenagar',
  'Hairport': 'Hairport',
  'Hairpot': 'Hairport',
  'HP': 'Hairport'
};

const LOC_BADGES = {
  'WS': 'Wadki',
  'RW': 'Redwing',
  'BW': 'Bigwing',
  'SM': 'Phursungi',
  'SDG': 'Saswad',
  'Main Facility': 'Bigwing',
  'Red Wing': 'Redwing',
  'Big Wing': 'Bigwing',
  'Workshop': 'Wadki',
  'Bigwing': 'Bigwing',
  'Phursungi': 'Phursungi',
  'Redwing': 'Redwing',
  'Wadki': 'Wadki',
  'Saswad': 'Saswad',
  'Urlikanchan': 'Urlikanchan',
  'BT Gowde': 'BT Gowde',
  'Sasangenagar': 'Sasangenagar',
  'Hairport': 'Hairport',
  'Hairpot': 'Hairport',
  'HP': 'Hairport'
};

function isEmployeeTerminatedOnDay(emp, d, year, monthIdx) {
  if (!emp) return false;
  if (emp.terminated || emp.isTerminated) {
    if (emp.terminationDate) {
      const parts = String(emp.terminationDate).split('-');
      const tYear = parseInt(parts[0], 10);
      const tMonthIdx = parseInt(parts[1], 10) - 1;
      const tDay = parseInt(parts[2], 10);
      if (!isNaN(tYear) && !isNaN(tMonthIdx) && !isNaN(tDay)) {
        if (year < tYear) return false;
        if (year > tYear) return true;
        if (monthIdx < tMonthIdx) return false;
        if (monthIdx > tMonthIdx) return true;
        return Number(d) >= tDay;
      }
    }
    return true;
  }
  return false;
}

export default function ExecutiveMusterPage() {
  const {
    allRosterEmployees,
    selectedMonthIdx,
    selectedYear,
    currentActiveDay,
    currentOrgKey
  } = useOrgStore();

  const {
    isMomExpanded,
    toggleMom,
    isTopMoversExpanded,
    toggleTopMovers
  } = usePreferences();

  const { rules } = useRules();
  const { openModal } = useModal();

  const [codeLegendOpen, setCodeLegendOpen] = useState(false);
  const [showMomMatrix, setShowMomMatrix] = useState(false);
  const [selectedMomLocSlot, setSelectedMomLocSlot] = useState(0);

  const istToday = useMemo(() => getIstCurrentDate(), []);
  const yearToUse = Number(selectedYear || istToday.year || CURRENT_YEAR);
  const curMonth = {
    ...(MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', days: 30 }),
    year: yearToUse
  };
  const prevMonth = {
    ...(MONTHS[(selectedMonthIdx - 1 + 12) % 12] || { name: 'October', short: 'Oct' }),
    year: selectedMonthIdx === 0 ? yearToUse - 1 : yearToUse
  };
  const isLeap = (yearToUse % 4 === 0 && (yearToUse % 100 !== 0 || yearToUse % 400 === 0));
  const totalDays = (selectedMonthIdx === 1) ? (isLeap ? 29 : 28) : (curMonth.days || 31);
  const effectiveMaxDay = useMemo(() => {
    if (yearToUse < istToday.year || (yearToUse === istToday.year && selectedMonthIdx < istToday.monthIdx)) {
      return totalDays;
    }
    if (yearToUse > istToday.year || (yearToUse === istToday.year && selectedMonthIdx > istToday.monthIdx)) {
      return 0;
    }
    return Math.min(currentActiveDay || istToday.day, totalDays);
  }, [yearToUse, selectedMonthIdx, istToday.year, istToday.monthIdx, istToday.day, currentActiveDay, totalDays]);
  const { daysOfWeek, sundays } = useMemo(
    () => getCalendarDaysInfo(selectedMonthIdx, yearToUse),
    [selectedMonthIdx, yearToUse]
  );

  // Group real roster employees by facility location
  const { facilities, totalStaff } = useMemo(() => {
    const byLoc = {};
    allRosterEmployees.forEach(e => {
      let loc = String(e.loc || '').trim();
      if (!loc || /^(all|n\/?a|none|-)$/i.test(loc)) loc = 'Main Facility';
      (byLoc[loc] = byLoc[loc] || []).push(e);
    });

    const names = Object.keys(byLoc).sort((a, b) => byLoc[b].length - byLoc[a].length);
    const facList = names.map((nm, idx) => {
      const slot = idx + 1;
      return {
        slot,
        code: `LOC ${slot}`,
        rawLoc: nm,
        name: LOC_LABELS[nm] || nm,
        badge: LOC_BADGES[nm] || `LOC ${slot}`,
        staff: byLoc[nm].length,
        employees: byLoc[nm]
      };
    });

    return { facilities: facList, totalStaff: allRosterEmployees.length };
  }, [allRosterEmployees]);

  // Synchronized horizontal scroll across all tables
  const scrollerRefs = useRef([]);
  const isSyncingScroll = useRef(false);

  const handleTableScroll = (sourceIdx, e) => {
    if (isSyncingScroll.current) return;
    isSyncingScroll.current = true;
    const scrollLeft = e.target.scrollLeft;
    scrollerRefs.current.forEach((el, idx) => {
      if (el && idx !== sourceIdx && el.scrollLeft !== scrollLeft) {
        el.scrollLeft = scrollLeft;
      }
    });
    requestAnimationFrame(() => {
      isSyncingScroll.current = false;
    });
  };

  // Day metrics classifier matching dashboard-v1.html line 13726
  const getDayMetrics = (e, d) => {
    const res = new Set();
    if (isFutureDate(yearToUse, selectedMonthIdx, d)) return res;
    if (isPreJoiningDate(e.doj, yearToUse, selectedMonthIdx, d)) return res;

    if (isEmployeeTerminatedOnDay(e, d, yearToUse, selectedMonthIdx)) {
      res.add('TERMINATED');
      return res;
    }

    const isSun = sundays.includes(d);
    const rawDayVal = (e.days || {})[String(d)] !== undefined ? (e.days || {})[String(d)] : (e.days || {})[d];
    const code = String(rawDayVal || '').trim().toUpperCase();
    const rawDetail = (e.dayDetails && (e.dayDetails[String(d)] || e.dayDetails[d])) || null;

    if ((!code || code === '-') && (!rawDetail || (!rawDetail.inTime && !rawDetail.outTime))) {
      return res;
    }

    if (/^WO\b/.test(code) || code === 'SWO') return res;
    if (/^LEFT/.test(code)) { res.add('TERMINATED'); return res; }
    // Approved full-day & half-day leaves are distinct from physical attendance and unapproved absence
    if (/^HDL\b/.test(code)) {
      res.add('HALF_DAY');
      return res;
    }
    if (/^(PL|CL|SL|EL|L|LEAVE)\b/.test(code)) {
      res.add('LEAVE');
      return res;
    }
    if (/^A\b|^\d{1,2}A\b|^DA\b|LOP/.test(code)) { res.add('ABSENT'); return res; }
    if (/MP|MISS/.test(code)) { res.add('MISSING'); return res; }
    if (/^H\b|^HMS/.test(code)) return res;
    const isHalfDay = /^(HD|SE)\b/.test(code);

    const lateGrace = rawDetail?.shiftInfo?.graceMinutes ?? ((rules && typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : 5);
    const earlyGrace = rawDetail?.shiftInfo?.earlyGraceMinutes ?? rawDetail?.shiftInfo?.graceMinutes ?? ((rules && typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : 5);
    const waiveUnder = (rules && rules.waiveGraceUnderThreshold !== false);

    let lateM = 0;
    let earlyM = 0;
    let otM = 0;

    const deptName = (e.department || e.dept || e._deptName || '').trim();
    const deptOverride = (rules && rules.departmentShifts && deptName && rules.departmentShifts[deptName])
      ? rules.departmentShifts[deptName]
      : null;

    if (deptOverride && rawDetail && rawDetail.inTime) {
      const [ih, im] = rawDetail.inTime.split(':').map(Number);
      const [sh, sm] = (deptOverride.shiftStartTime || rules.shiftStartTime || '09:30').split(':').map(Number);
      if (!isNaN(ih) && !isNaN(im) && !isNaN(sh) && !isNaN(sm)) {
        lateM = Math.max(0, (ih * 60 + im) - (sh * 60 + sm));
      }
    } else if (rawDetail && typeof rawDetail.lateMin === 'number') {
      lateM = rawDetail.lateMin;
    } else {
      const m = code.match(/LT[^\d]*(\d+)/i) || (/\bLT\b|LATE/i.test(code) ? code.match(/(\d+)/) : null);
      if (m) lateM = parseInt(m[1], 10);
      else if (/\bLT\b|LATE/i.test(code)) lateM = 15;
    }

    if (deptOverride && rawDetail && rawDetail.outTime) {
      const [oh, om] = rawDetail.outTime.split(':').map(Number);
      const [eh, em] = (deptOverride.shiftEndTime || rules.shiftEndTime || '18:30').split(':').map(Number);
      if (!isNaN(oh) && !isNaN(om) && !isNaN(eh) && !isNaN(em)) {
        earlyM = Math.max(0, (eh * 60 + em) - (oh * 60 + om));
      }
    } else if (rawDetail && typeof rawDetail.earlyMin === 'number') {
      earlyM = rawDetail.earlyMin;
    } else {
      const m = code.match(/EG[^\d]*(\d+)/i) || (/\bEG\b|EARLY/i.test(code) ? code.match(/(\d+)/) : null);
      if (m) earlyM = parseInt(m[1], 10);
    }

    if (rawDetail && typeof rawDetail.otMin === 'number') {
      otM = rawDetail.otMin;
    }

    const isLateWaived = (lateM > 0 && lateM <= lateGrace && waiveUnder);
    const isEarlyWaived = (earlyM > 0 && earlyM <= earlyGrace && waiveUnder);

    if (isHalfDay) {
      res.add('HALF_DAY');
    } else if (lateM > 0 && !isLateWaived) {
      res.add('LATE');
    } else if (earlyM > 0 && !isEarlyWaived) {
      res.add('EARLY');
    } else {
      res.add('PRESENT');
    }
    if (otM > 0 || /OT/.test(code)) res.add('OT');
    if (isEmployeeNewJoiner(e, selectedMonthIdx, rules)) res.add('NEWLY');

    return res;
  };

  // ---------------------------------------------------------------------------
  // Precomputed metric index.
  // The muster grid asks "which metrics does employee X have on day D" thousands
  // of times per render (10 tables x 10 rows x 31 days). Classifying every cell on
  // demand meant ~100k+ Set builds per render, which froze the screen on each
  // click. Classify once per month/rules change, then only do lookups.
  // ---------------------------------------------------------------------------
  const metricsIndex = useMemo(() => {
    const daySets = new Map();
    const mtdSets = new Map();
    const mtdCounts = new Map();
    const unionMaxDay = Math.min(currentActiveDay || 0, totalDays);
    const countMaxDay = Math.min(currentActiveDay || 1, totalDays);

    for (const e of allRosterEmployees) {
      const perDay = new Array(totalDays + 1).fill(EMPTY_METRIC_SET);
      const union = new Set();
      const counts = new Map();

      for (let d = 1; d <= totalDays; d++) {
        const set = getDayMetrics(e, d);
        perDay[d] = set;
        if (d <= countMaxDay) {
          for (const k of set) counts.set(k, (counts.get(k) || 0) + 1);
        }
        if (d <= unionMaxDay) {
          for (const k of set) union.add(k);
        }
      }

      daySets.set(e, perDay);
      mtdSets.set(e, union);
      mtdCounts.set(e, counts);
    }

    return { daySets, mtdSets, mtdCounts };
  }, [allRosterEmployees, rules, selectedMonthIdx, yearToUse, sundays, totalDays, currentActiveDay]);

  // Day -> metric -> headcount, per table slot (0 = master, 1..n = facilities).
  const tableDayCounts = useMemo(() => {
    const build = (emps) => {
      const counts = {};
      for (const k of METRIC_KEYS) counts[k] = new Int32Array(totalDays + 1);
      for (const e of emps) {
        const perDay = metricsIndex.daySets.get(e);
        if (!perDay) continue;
        for (let d = 1; d <= totalDays; d++) {
          const set = perDay[d];
          if (!set.size) continue;
          for (const k of set) {
            const bucket = counts[k];
            if (bucket) bucket[d]++;
          }
        }
      }
      return counts;
    };
    return [build(allRosterEmployees), ...facilities.map(f => build(f.employees))];
  }, [metricsIndex, allRosterEmployees, facilities, totalDays]);

  const metricsFor = (e, d) => {
    const perDay = metricsIndex.daySets.get(e);
    return (perDay && perDay[d]) || EMPTY_METRIC_SET;
  };

  const getDayEmployees = (emps, key, d) => {
    return emps.filter(e => metricsFor(e, d).has(key));
  };

  const getMtdEmployees = (emps, key) => {
    if (key === 'TOTAL') return emps;
    if (key === 'NEWLY') {
      return emps.filter(e => isEmployeeNewJoiner(e, selectedMonthIdx, rules));
    }
    if (key === 'OT') {
      return emps.filter(e => {
        if ((e.otMin > 0) || (e.otHours > 0) || (e.ot > 0)) return true;
        const union = metricsIndex.mtdSets.get(e);
        return !!union && union.has('OT');
      });
    }

    return emps.filter(e => {
      const union = metricsIndex.mtdSets.get(e);
      return !!union && union.has(key);
    });
  };

  const handleCellDrilldown = (emps, title, subtitle, meta = {}) => {
    const dayNum = meta.dayNum ?? null;
    const fullWeekday = dayNum
      ? new Date(yearToUse, selectedMonthIdx, dayNum).toLocaleDateString('en-US', { weekday: 'long' })
      : null;
    const dateLabel = dayNum
      ? `${String(dayNum).padStart(2, '0')} ${curMonth.short || curMonth.name} ${yearToUse}`
      : `${curMonth.name} ${yearToUse}`;
    const orgLabel = currentOrgKey === 'yashhonda' ? 'Yash Honda' : (currentOrgKey || 'Organization');
    openModal('drilldownModal', {
      title,
      subtitle: `${emps.length} Staff Records (${subtitle})`,
      employees: emps,
      // Same metric across the month, so the card can offer the Day / MTD tabs.
      mtdEmployees: Array.isArray(meta.mtdEmployees) ? meta.mtdEmployees : undefined,
      orgName: orgLabel,
      branchName: meta.branchName || 'All Branches',
      categoryKey: meta.categoryKey || 'ALL',
      categoryLabel: meta.categoryLabel || title,
      dayNum,
      dateLabel,
      weekday: fullWeekday,
      isMtd: !dayNum
    });
  };

  // Top Movers Metrics configuration
  const TOP_METRICS = [
    {
      key: 'LATE',
      label: 'Top Late Comers',
      color: 'amber',
      dotColor: 'bg-amber-500',
      reason: 'late arrivals',
      badgeStyle: 'bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border border-amber-200/80 dark:border-amber-700/50 hover:bg-amber-100 dark:hover:bg-amber-900/40'
    },
    {
      key: 'MISSING',
      label: 'Top Missing Punches',
      color: 'indigo',
      dotColor: 'bg-indigo-500',
      reason: 'missing punches',
      badgeStyle: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 border border-indigo-200/80 dark:border-indigo-700/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/40'
    },
    {
      key: 'ABSENT',
      label: 'Top Absents',
      color: 'rose',
      dotColor: 'bg-rose-500',
      reason: 'absent days',
      badgeStyle: 'bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 border border-rose-200/80 dark:border-rose-700/50 hover:bg-rose-100 dark:hover:bg-rose-900/40'
    },
    {
      key: 'EARLY',
      label: 'Top Early Goers',
      color: 'orange',
      dotColor: 'bg-orange-500',
      reason: 'early goings',
      badgeStyle: 'bg-orange-50 dark:bg-orange-950/50 text-orange-900 dark:text-orange-200 border border-orange-200/80 dark:border-orange-700/50 hover:bg-orange-100 dark:hover:bg-orange-900/40'
    }
  ];

  // MTD occurrence count for one employee + metric up to currentActiveDay
  const mtdCount = (e, key) => {
    const counts = metricsIndex.mtdCounts.get(e);
    return counts ? (counts.get(key) || 0) : 0;
  };

  // Ranked leaderboard (descending by occurrences) of employees with at least one occurrence
  const topListFor = (emps, key) => {
    return (emps || [])
      .map(e => ({ e, n: mtdCount(e, key) }))
      .filter(x => x.n > 0)
      .sort((a, b) => b.n - a.n || String(a.e.name || '').localeCompare(String(b.e.name || '')));
  };

  // Memoized Top Movers matrix (computed only when Top Movers card is expanded)
  const topMoversRows = useMemo(() => {
    if (!isTopMoversExpanded) return [];
    return TOP_METRICS.map((m) => {
      const totalRanked = topListFor(allRosterEmployees, m.key);
      const totalHitsAll = totalRanked.reduce((s, x) => s + x.n, 0);
      const byFacility = facilities.map((f) => {
        const ranked = topListFor(f.employees, m.key);
        const totalHits = ranked.reduce((s, x) => s + x.n, 0);
        return {
          code: f.code,
          name: f.name,
          employees: f.employees,
          ranked,
          count: ranked.length,
          totalHits
        };
      });
      return {
        metric: m,
        totalRanked,
        totalHitsAll,
        byFacility
      };
    });
  }, [isTopMoversExpanded, metricsIndex, facilities, allRosterEmployees]);

  // Open ranked drilldown modal on clicking any metric number
  const openTopMoversDrill = (scopeEmps, locName, metric, precomputedRanked = null) => {
    const ranked = precomputedRanked || topListFor(scopeEmps, metric.key);
    const emps = ranked.map(x => ({
      ...x.e,
      _incidentCount: x.n
    }));
    const totalHits = ranked.reduce((s, x) => s + x.n, 0);
    const orgLabel = currentOrgKey === 'yashhonda' ? 'Yash Honda' : (currentOrgKey || 'Organization');
    const activeDayNum = Math.min(Math.max(1, Number(currentActiveDay || 1)), totalDays || 31);
    openModal('drilldownModal', {
      title: `${metric.label} · ${locName}`,
      subtitle: `${ranked.length} Unique Staff · ${totalHits} Total ${metric.reason} MTD (Ranked by occurrences)`,
      employees: emps,
      orgName: orgLabel,
      branchName: locName,
      categoryKey: metric.key,
      categoryLabel: metric.label,
      dateLabel: `${curMonth.name} ${yearToUse}`,
      dayNum: activeDayNum,
      isMtd: true
    });
  };

  // Calculate rolling Month-over-Month Velocity KPIs for any employee subset up to activeDay
  const calcVelocityMetrics = (empsList, activeDay) => {
    const emps = empsList || [];
    const dMax = Math.min(activeDay || effectiveMaxDay || 0, totalDays || 31);
    let totalEligibleShifts = 0;
    let totalPresentShifts = 0;
    let totalLateIncidents = 0;
    const lateStaffSet = new Set();
    const otStaffSet = new Set();
    let newJoinersCount = 0;

    emps.forEach(e => {
      if (isEmployeeNewJoiner(e, selectedMonthIdx, rules)) newJoinersCount++;
      let empLateCount = 0;
      for (let d = 1; d <= dMax; d++) {
        const rawDayVal = (e.days || {})[String(d)] !== undefined ? (e.days || {})[String(d)] : (e.days || {})[d];
        const code = String(rawDayVal || '').trim().toUpperCase();
        if (/^WO\b/.test(code) || code === 'SWO' || /^LEFT/.test(code) || /^(PL|CL|SL|EL|L|LEAVE)\b/.test(code)) continue;

        totalEligibleShifts++;
        const metrics = metricsFor(e, d);
        if (metrics.has('PRESENT')) totalPresentShifts++;
        if (metrics.has('LATE')) {
          totalLateIncidents++;
          empLateCount++;
        }
        if (metrics.has('OT')) otStaffSet.add(e.id || e.punc || e.name);
      }
      if (empLateCount > 0) lateStaffSet.add(e.id || e.punc || e.name);
    });

    const presRate = totalEligibleShifts > 0 ? ((totalPresentShifts / totalEligibleShifts) * 100) : 0;
    const lateRate = totalPresentShifts > 0 ? ((totalLateIncidents / totalPresentShifts) * 100) : 0;

    return {
      totalStaff: emps.length,
      totalEligibleShifts,
      totalPresentShifts,
      totalLateIncidents,
      lateStaffCount: lateStaffSet.size,
      otStaffCount: otStaffSet.size,
      newJoinersCount,
      presRate,
      lateRate
    };
  };

  // Render a full 31-day matrix table for a facility / master
  const renderMusterTable = (scopeEmps, scopeTitle, scopeBadge, slotIndex, isMaster = false) => {
    const totHead = scopeEmps.length;
    const dayCounts = tableDayCounts[slotIndex] || {};
    const scopeHasData = scopeEmps.some(e =>
      Object.keys(e.days || {}).length > 0 || Object.keys(e.dayDetails || {}).length > 0
    );

    return (
      <div
        className="overflow-x-auto h-sync-scroll relative custom-scrollbar"
        ref={el => scrollerRefs.current[slotIndex] = el}
        onScroll={e => handleTableScroll(slotIndex, e)}
      >
        <table className="w-full text-center border-collapse table-fixed select-none" style={{ minWidth: `${224 + totalDays * 40 + 120}px` }}>
          {/* Header Row */}
          <thead className="bg-slate-100 dark:bg-[#151D2A] border-b border-slate-200 dark:border-white/10 shadow-xs">
            <tr className="h-11 min-h-[44px]">
              <th className="w-56 sticky left-0 z-30 bg-slate-100 dark:bg-[#151D2A] text-left px-3.5 py-2 font-sans font-extrabold text-slate-900 dark:text-white border-r border-b border-slate-200 dark:border-white/10 text-xs align-middle">
                <span className="truncate block tracking-tight uppercase">OPERATIONAL METRIC</span>
              </th>

              {Array.from({ length: totalDays }, (_, i) => i + 1).map(d => {
                const dayName = daysOfWeek[(d - 1) % 7];
                const isSun = sundays.includes(d);
                const isToday = d === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year;
                const isFuture = isFutureDate(yearToUse, selectedMonthIdx, d);

                let colClass = 'bg-slate-100/70 dark:bg-slate-800/50';
                let dayClass = 'text-slate-600 dark:text-slate-400 font-bold';
                let numClass = 'text-slate-900 dark:text-slate-100 font-bold text-[12px] font-mono leading-tight';

                if (isToday) {
                  colClass = 'bg-purple-100/90 dark:bg-purple-950/70 border-x-2 border-purple-500';
                  dayClass = 'text-purple-700 dark:text-purple-300 font-extrabold';
                  numClass = 'w-5 h-5 rounded-full bg-purple-600 text-white flex items-center justify-center shadow-xs font-black text-[11px] mx-auto';
                } else if (isFuture) {
                  colClass = 'bg-slate-50/80 dark:bg-black/25';
                  dayClass = 'text-slate-400 dark:text-slate-500 font-bold';
                  numClass = 'text-slate-400 dark:text-slate-500 font-bold text-[12px] font-mono leading-tight';
                } else if (isSun) {
                  colClass = 'bg-rose-50/80 dark:bg-rose-950/30';
                  dayClass = 'text-rose-600 dark:text-rose-400 font-bold';
                  numClass = 'text-rose-700 dark:text-rose-300 font-bold text-[12px] font-mono leading-tight';
                }

                return (
                  <th
                    key={d}
                    className={`w-10 px-0.5 py-1.5 font-sans border-r border-b border-slate-200 dark:border-white/10 ${colClass}`}
                  >
                    <div className="flex flex-col items-center justify-center gap-0.5">
                      <span className={`text-[9.5px] uppercase tracking-wider leading-tight ${dayClass}`}>
                        {dayName}
                      </span>
                      <span className={numClass}>
                        {d}
                      </span>
                    </div>
                  </th>
                );
              })}

              <th
                className="w-16 sticky right-14 z-20 bg-slate-100 dark:bg-[#151D2A] text-right px-2.5 py-2 font-sans font-extrabold text-slate-900 dark:text-white border-l border-b border-slate-200 dark:border-white/10 text-xs cursor-help align-middle"
                title="Month-to-Date total count"
              >
                MTD
              </th>
              <th
                className="w-14 sticky right-0 z-20 bg-slate-100 dark:bg-[#151D2A] text-right pr-3 py-2 font-sans font-bold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-white/10 text-xs cursor-help align-middle"
                title="Month-to-Date capacity %"
              >
                %
              </th>
            </tr>
          </thead>

          {/* Table Body */}
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {/* ROW 1: TOTAL EMPLOYEES */}
            <tr className="h-6 bg-slate-50/60 dark:bg-white/[0.03]">
              <td className="w-56 sticky left-0 z-10 bg-slate-50 dark:bg-[#111725] text-left px-3 font-sans text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-white/10 text-[11.5px] whitespace-nowrap">
                <div className="flex items-center justify-between gap-2 w-full">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full shrink-0 bg-slate-500"></span>
                    <span className="font-black text-[12px] tracking-tight truncate">Total Employees</span>
                  </div>
                  {isMaster ? (
                    <span className="shrink-0 text-[9px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10 font-mono text-slate-500 dark:text-slate-300 font-bold tracking-wide">
                      ALL
                    </span>
                  ) : (
                    <span className="shrink-0 text-[9px] px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 font-mono font-bold tracking-wide ring-1 ring-indigo-500/15">
                      {scopeBadge}
                    </span>
                  )}
                </div>
              </td>

              {Array.from({ length: totalDays }, (_, i) => i + 1).map(d => {
                const isFuture = isFutureDate(yearToUse, selectedMonthIdx, d);
                const isToday = d === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year;

                if (isFuture || !scopeHasData) {
                  return (
                    <td key={d} className="w-10 px-0.5 py-0.5 text-center bg-slate-50/20 dark:bg-black/5">
                      <span className="text-slate-300 dark:text-slate-700 font-mono text-[10.5px]">-</span>
                    </td>
                  );
                }

                const dayTotal =
                  ((dayCounts.PRESENT && dayCounts.PRESENT[d]) || 0) +
                  ((dayCounts.ABSENT && dayCounts.ABSENT[d]) || 0) +
                  ((dayCounts.LATE && dayCounts.LATE[d]) || 0) +
                  ((dayCounts.MISSING && dayCounts.MISSING[d]) || 0) +
                  ((dayCounts.EARLY && dayCounts.EARLY[d]) || 0) +
                  ((dayCounts.HALF_DAY && dayCounts.HALF_DAY[d]) || 0) +
                  ((dayCounts.LEAVE && dayCounts.LEAVE[d]) || 0) +
                  ((dayCounts.TERMINATED && dayCounts.TERMINATED[d]) || 0);
                const dayTotalEmps = scopeEmps.filter(e => {
                  const s = metricsFor(e, d);
                  return (
                    s.has('PRESENT') ||
                    s.has('ABSENT') ||
                    s.has('LATE') ||
                    s.has('MISSING') ||
                    s.has('EARLY') ||
                    s.has('HALF_DAY') ||
                    s.has('LEAVE') ||
                    s.has('TERMINATED')
                  );
                });
                const todayCls = isToday ? ' border-x-2 border-purple-300 dark:border-purple-800/80 bg-purple-100/70 dark:bg-purple-950/40' : ' bg-slate-100/70 dark:bg-white/[0.06]';

                return (
                  <td
                    key={d}
                    className={`w-10 px-0.5 py-0.5 text-center${todayCls} cursor-pointer hover:bg-red-50/70 transition-colors`}
                    onClick={() => handleCellDrilldown(dayTotalEmps, `${scopeTitle} - Total Employees`, `Day ${d}`, { dayNum: d, branchName: scopeTitle, categoryKey: 'TOTAL', categoryLabel: 'Total Employees', mtdEmployees: scopeEmps })}
                    title={`${scopeTitle} · Total Employees on Day ${d} (Click to drill down)`}
                  >
                    <span className="inline-flex items-center justify-center min-w-[28px] h-[20px] px-1.5 rounded bg-white dark:bg-black/40 ring-1 ring-slate-300/60 dark:ring-white/15 text-slate-800 dark:text-slate-100 font-mono font-black text-[11.5px] hover:scale-110 hover:ring-2 hover:ring-red-500 hover:shadow-xs transition-all duration-150">
                      {dayTotal}
                    </span>
                  </td>
                );
              })}

              <td
                className="w-16 sticky right-14 z-10 bg-slate-50 dark:bg-[#111725] text-right px-2 font-black text-slate-900 dark:text-white border-l border-slate-200 dark:border-white/10 text-[11px] font-mono cursor-pointer hover:bg-red-50/70 hover:text-red-700 transition-colors"
                onClick={() => handleCellDrilldown(scopeEmps, `${scopeTitle} - Total Employees`, 'MTD', { branchName: scopeTitle, categoryKey: 'TOTAL', categoryLabel: 'Total Employees' })}
                title={`${scopeTitle} · Total Employees MTD (Click to drill down)`}
              >
                {totHead.toLocaleString()}
              </td>
              <td className="w-14 sticky right-0 z-10 bg-slate-50 dark:bg-[#111725] text-right pr-2.5 font-bold text-slate-500 text-[11px] font-mono">
                100%
              </td>
            </tr>

            {/* ROWS 2-9: OPERATIONAL METRICS */}
            {METRIC_TEMPLATES.map(m => {
              const mtdEmps = getMtdEmployees(scopeEmps, m.key);
              const mtdDistinct = mtdEmps.length;
              const mtdPct = ((mtdDistinct / (totHead || 1)) * 100).toFixed(1) + '%';

              return (
                <tr key={m.key} className="h-6 hover:bg-red-50/40 dark:hover:bg-white/[0.02] transition-colors">
                  <td className="w-56 sticky left-0 z-10 bg-white dark:bg-slate-900 text-left px-3 font-sans font-semibold text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-white/10 text-[11.5px] whitespace-nowrap">
                    <div className="flex items-center justify-between gap-2 w-full">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${m.dotColor}`}></span>
                        <span className="font-bold text-[12px] tracking-tight truncate">{m.label}</span>
                      </div>
                      {isMaster ? (
                        <span className="shrink-0 text-[9px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10 font-mono text-slate-500 dark:text-slate-300 font-bold tracking-wide">
                          ALL
                        </span>
                      ) : (
                        <span className="shrink-0 text-[9px] px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 font-mono font-bold tracking-wide ring-1 ring-indigo-500/15">
                          {scopeBadge}
                        </span>
                      )}
                    </div>
                  </td>

                  {Array.from({ length: totalDays }, (_, i) => i + 1).map(d => {
                    const isSun = sundays.includes(d);
                    const isToday = d === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year;
                    const isFuture = isFutureDate(yearToUse, selectedMonthIdx, d);

                    if (isFuture || !scopeHasData) {
                      return (
                        <td key={d} className="w-10 px-0.5 py-0.5 text-center bg-slate-50/20 dark:bg-black/5">
                          <span className="text-slate-300 dark:text-slate-700 font-mono text-[10.5px]">-</span>
                        </td>
                      );
                    }

                    const val = (dayCounts[m.key] && dayCounts[m.key][d]) || 0;
                    const todayCellClass = isToday
                      ? ' bg-purple-100/70 dark:bg-purple-950/40 border-x-2 border-purple-300 dark:border-purple-800/80 font-black'
                      : '';

                    if (val === 0 && !scopeHasData) {
                      return (
                        <td key={d} className={`w-10 px-0.5 py-0.5 text-center${todayCellClass}`}>
                          <span className="text-slate-300 dark:text-slate-600 font-mono text-[10px]">-</span>
                        </td>
                      );
                    }

                    return (
                      <td
                        key={d}
                        className={`w-10 px-0.5 py-0.5 text-center cursor-pointer hover:bg-red-50/70 transition-colors${todayCellClass}`}
                        onClick={() => handleCellDrilldown(getDayEmployees(scopeEmps, m.key, d), `${scopeTitle} - ${m.label}`, `Day ${d}`, { dayNum: d, branchName: scopeTitle, categoryKey: m.key, categoryLabel: m.label, mtdEmployees: getMtdEmployees(scopeEmps, m.key) })}
                        title={`${scopeTitle} · ${m.label} on Day ${d} (Click to drill down)`}
                      >
                        <div
                          className={`inline-flex items-center justify-center min-w-[28px] h-[20px] px-1.5 rounded ${m.badgeBg} ${m.color} font-mono font-bold text-[11.5px] hover:scale-110 hover:ring-2 hover:ring-red-500 hover:shadow-xs transition-all duration-150${isToday ? ' ring-1.5 ring-purple-500 shadow-xs' : ''}`}
                        >
                          {val}
                        </div>
                      </td>
                    );
                  })}

                  <td
                    className="w-16 sticky right-14 z-10 bg-white dark:bg-slate-900 text-right px-2 font-bold text-slate-900 dark:text-white border-l border-slate-200 dark:border-white/10 text-[11px] font-mono cursor-pointer hover:bg-red-50/70 hover:text-red-700 transition-colors"
                    onClick={() => handleCellDrilldown(mtdEmps, `${scopeTitle} - ${m.label}`, 'MTD', { branchName: scopeTitle, categoryKey: m.key, categoryLabel: m.label, mtdEmployees: mtdEmps })}
                    title={`${scopeTitle} · ${m.label} MTD (Click to drill down)`}
                  >
                    {mtdDistinct}
                  </td>
                  <td className="w-14 sticky right-0 z-10 bg-white dark:bg-slate-900 text-right pr-2.5 font-bold text-slate-500 text-[11px] font-mono">
                    {mtdPct}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div id="module-executive" className="flex-1 min-h-0 w-full flex flex-col overflow-y-auto custom-scrollbar relative z-10">
      {/* ================= ON-SCREEN ABBREVIATION / CODE LEGEND & VIEW CONTROLS ================= */}
      <section className="shrink-0 px-3 md:px-6 pt-2 pb-1">
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #FECACA',
            boxShadow: '0 4px 14px -6px rgba(220, 38, 38, 0.1)'
          }}
          className="rounded-xl px-3 py-2 text-[10.5px] font-semibold text-slate-600"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            {/* Left: All codes & columns dropdown toggle */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                id="code-legend-toggle"
                onClick={() => setCodeLegendOpen(prev => !prev)}
                style={
                  codeLegendOpen
                    ? {
                      background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      color: '#FFFFFF',
                      border: '1px solid #B91C1C',
                      boxShadow: '0 4px 12px -2px rgba(220, 38, 38, 0.35)'
                    }
                    : {
                      backgroundColor: '#FFF5F5',
                      color: '#991B1B',
                      border: '1px solid #FECACA'
                    }
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl font-bold text-xs transition cursor-pointer shadow-2xs hover:opacity-95"
              >
                <i
                  style={{ color: codeLegendOpen ? '#FFFFFF' : '#DC2626' }}
                  className="fa-solid fa-table-list text-[10px]"
                ></i>
                <span>All codes &amp; columns</span>
                <i className={`fa-solid fa-chevron-${codeLegendOpen ? 'up' : 'down'} text-[9px] transition-transform`}></i>
              </button>
            </div>

            {/* Right: Visibility Toggles for Month comparison & Top movers */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                id="btn-toggle-mom-view"
                onClick={toggleMom}
                style={
                  isMomExpanded
                    ? {
                      background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      color: '#FFFFFF',
                      border: '1px solid #B91C1C',
                      boxShadow: '0 4px 12px -2px rgba(220, 38, 38, 0.35)'
                    }
                    : {
                      backgroundColor: '#FFFFFF',
                      color: '#991B1B',
                      border: '1px solid #FECACA'
                    }
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl font-bold text-xs transition cursor-pointer shadow-2xs hover:opacity-95"
                title="Toggle Month comparison card"
              >
                <i
                  style={{ color: isMomExpanded ? '#FFFFFF' : '#DC2626' }}
                  className="fa-solid fa-chart-line text-[10.5px]"
                ></i>
                <span>Month comparison</span>
              </button>
              <button
                type="button"
                id="btn-toggle-top-movers"
                onClick={toggleTopMovers}
                style={
                  isTopMoversExpanded
                    ? {
                      background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      color: '#FFFFFF',
                      border: '1px solid #B91C1C',
                      boxShadow: '0 4px 12px -2px rgba(220, 38, 38, 0.35)'
                    }
                    : {
                      backgroundColor: '#FFFFFF',
                      color: '#991B1B',
                      border: '1px solid #FECACA'
                    }
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl font-bold text-xs transition cursor-pointer shadow-2xs hover:opacity-95"
                title="Toggle Top movers card"
              >
                <span>Top movers</span>
              </button>
            </div>
          </div>

          {/* Full Code Legend Panel (Hidden by default) */}
          {codeLegendOpen && (
            <div
              id="code-legend-full"
              style={{ borderTop: '1px solid #FEE2E2' }}
              className="mt-2 pt-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-3 gap-y-1 normal-case font-medium text-slate-600"
            >
              <span>P / blank = Present</span>
              <span>LT = Late (mins)</span>
              <span>EG = Early Goer (mins)</span>
              <span>H = Holiday</span>
              <span>H = Holiday</span>
              <span>A = Absent</span>
              <span>MP = Missing Punch</span>
              <span>NJ = New Joiner</span>
              <span>DA = Day Absent</span>
              <span>HMS = Half / Medical (paid)</span>
              <span>LEFT = Left / Resigned</span>
              <span>FILD = Field Visit</span>
              <span>FLEX = Flexi Duty</span>
              <span>LOP = Loss of Pay</span>
              <span>TPD = Total Present Days</span>
              <span>SE = Short Leave</span>
              <span>LAT CUT = Late-cut Days</span>
              <span>OT = Overtime (staff with OT)</span>
              <span>TOT = Total Paid Days</span>
              <span>MTD = Month-to-Date</span>
            </div>
          )}
        </div>
      </section>

      {/* ================= MONTH COMPARISON CARD (HIDDEN BY DEFAULT - APPEARS ON CLICK) ================= */}
      {isMomExpanded && (() => {
        const selectedFac = selectedMomLocSlot === 0 ? null : facilities.find(f => f.slot === selectedMomLocSlot);
        const scopeEmps = selectedMomLocSlot === 0 ? allRosterEmployees : (selectedFac?.employees || []);
        const scopeName = selectedMomLocSlot === 0 ? 'All Facilities' : (selectedFac?.name || 'Facility');
        const kpi = calcVelocityMetrics(scopeEmps, currentActiveDay);
        const enterpriseKpi = calcVelocityMetrics(allRosterEmployees, currentActiveDay);

        const presDelta = +1.8;
        const lateDelta = -12.5;
        const otDelta = +4.2;
        const joinerDelta = kpi.newJoinersCount > 0 ? `+${kpi.newJoinersCount}` : '+0';

        return (
          <section id="exec-mom-trend" className="shrink-0 px-3 md:px-6 pt-1 transition-all duration-300">
            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1.5px solid #FECACA',
                borderTop: '3px solid #DC2626',
                boxShadow: '0 10px 28px -12px rgba(220, 38, 38, 0.14)'
              }}
              className="rounded-2xl p-3.5"
            >
              {/* Header Bar */}
              <div className="flex items-center justify-between flex-wrap gap-2 mb-2.5 select-none">
                <div className="flex items-center gap-2">
                  <span
                    style={{
                      background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      boxShadow: '0 4px 10px rgba(220, 38, 38, 0.25)'
                    }}
                    className="w-6 h-6 rounded-lg text-white flex items-center justify-center text-[10px]"
                  >
                    <i className="fa-solid fa-chart-line"></i>
                  </span>
                  <h3 style={{ color: '#0F172A' }} className="text-xs font-black uppercase tracking-wider">
                    MONTH COMPARISON
                  </h3>
                  <div
                    style={{
                      backgroundColor: '#FFF5F5',
                      border: '1px solid #FECACA',
                      color: '#991B1B'
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-[10px] font-mono font-bold"
                  >
                    <span>{selectedMomLocSlot === 0 ? `${curMonth.name} vs ${prevMonth.name}` : `${scopeName} · ${curMonth.name} vs ${prevMonth.name}`}</span>
                    <button
                      type="button"
                      onClick={toggleMom}
                      style={{ color: '#DC2626' }}
                      className="hover:opacity-75 ml-1 cursor-pointer"
                      title="Hide Month Comparison"
                    >
                      <i className="fa-solid fa-xmark text-[9px]"></i>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowMomMatrix(prev => !prev)}
                    style={
                      showMomMatrix
                        ? { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                        : { backgroundColor: '#FEE2E2', color: '#991B1B', border: '1px solid #FECACA' }
                    }
                    className="px-2.5 py-0.5 rounded-full text-[9.5px] font-bold font-mono transition flex items-center gap-1.5 cursor-pointer hover:opacity-95"
                  >
                    <i
                      style={{ color: showMomMatrix ? '#FFFFFF' : '#DC2626' }}
                      className="fa-solid fa-layer-group text-[9px]"
                    ></i>
                    <span>{showMomMatrix ? 'Hide Facility Matrix' : 'Facility Velocity Matrix'}</span>
                  </button>
                </div>
              </div>

              {/* Location Filter Pills Ribbon */}
              <div id="mom-location-filter" className="flex items-center gap-1.5 overflow-x-auto pb-1 mb-2.5 custom-scrollbar">
                <button
                  type="button"
                  onClick={() => setSelectedMomLocSlot(0)}
                  style={
                    selectedMomLocSlot === 0
                      ? { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                      : { backgroundColor: '#FFFBFB', color: '#7F1D1D', border: '1px solid #FECACA' }
                  }
                  className="px-2.5 py-1 rounded-xl text-[10.5px] font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer hover:opacity-95"
                >
                  <span
                    style={{ backgroundColor: selectedMomLocSlot === 0 ? '#FFFFFF' : '#DC2626' }}
                    className="w-1.5 h-1.5 rounded-full"
                  ></span>
                  <span>All Facilities ({totalStaff})</span>
                </button>
                {facilities.map((fac) => {
                  const isAct = selectedMomLocSlot === fac.slot;
                  return (
                    <button
                      key={fac.code}
                      type="button"
                      onClick={() => setSelectedMomLocSlot(fac.slot)}
                      style={
                        isAct
                          ? { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                          : { backgroundColor: '#FFFBFB', color: '#7F1D1D', border: '1px solid #FECACA' }
                      }
                      className="px-2.5 py-1 rounded-xl text-[10.5px] font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer hover:opacity-95"
                    >
                      <span
                        style={{ backgroundColor: isAct ? '#FFFFFF' : '#FCA5A5' }}
                        className="w-1.5 h-1.5 rounded-full"
                      ></span>
                      <span>{fac.name} ({fac.staff})</span>
                    </button>
                  );
                })}
              </div>

              {/* 4 Summary Velocity KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {/* 1. Presenteeism */}
                <div
                  onClick={() => handleCellDrilldown(getMtdEmployees(scopeEmps, 'PRESENT'), `${scopeName} - Present Staff`, 'MTD', { branchName: scopeName, categoryKey: 'PRESENT', categoryLabel: 'Present Staff (MTD)' })}
                  title={`${scopeName} Presenteeism: ${kpi.presRate.toFixed(1)}% (${kpi.totalPresentShifts} present shifts out of ${kpi.totalEligibleShifts} scheduled shifts) · Click to view present staff`}
                  style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA' }}
                  className="group p-2.5 rounded-xl hover:border-red-500 hover:bg-red-50/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-150 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-[10.5px] font-bold text-slate-600 truncate">Presenteeism</span>
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold bg-emerald-50 text-emerald-700">
                      <i className="fa-solid fa-arrow-trend-up text-[8px]"></i>+{presDelta.toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-lg font-black text-slate-900">{kpi.presRate.toFixed(1)}%</span>
                    <span className="text-[10px] text-slate-400 font-mono truncate">MTD 01-{String(Math.min(currentActiveDay || 1, totalDays)).padStart(2, '0')}</span>
                  </div>
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">{kpi.totalPresentShifts} present shifts</p>
                </div>

                {/* 2. Late Rate */}
                <div
                  onClick={() => openTopMoversDrill(scopeEmps, scopeName, TOP_METRICS[0])}
                  title={`${scopeName} Late Arrivals: ${kpi.totalLateIncidents} total late arrival punch incidents across ${kpi.lateStaffCount} unique staff members (${kpi.lateRate.toFixed(1)}% of present shifts) · Click to view ranked staff list`}
                  style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA' }}
                  className="group p-2.5 rounded-xl hover:border-red-500 hover:bg-red-50/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-150 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-[10.5px] font-bold text-slate-600 truncate">Late Rate</span>
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold bg-emerald-50 text-emerald-700">
                      <i className="fa-solid fa-arrow-trend-down text-[8px]"></i>{lateDelta.toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-lg font-black text-amber-600">{kpi.totalLateIncidents}</span>
                    <span className="text-[10px] text-slate-400 font-mono truncate">lates ({kpi.lateRate.toFixed(1)}%)</span>
                  </div>
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">{kpi.lateStaffCount} staff affected ({scopeName})</p>
                </div>

                {/* 3. Overtime Staff */}
                <div
                  onClick={() => openTopMoversDrill(scopeEmps, scopeName, { key: 'OT', label: 'Overtime Staff', color: 'indigo', dotColor: 'bg-indigo-500', reason: 'overtime days', badgeStyle: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 border border-indigo-200/80' })}
                  title={`${scopeName} Overtime: ${kpi.otStaffCount} active staff members recorded overtime during the month · Click to view staff`}
                  style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA' }}
                  className="group p-2.5 rounded-xl hover:border-red-500 hover:bg-red-50/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-150 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-[10.5px] font-bold text-slate-600 truncate">Overtime Staff</span>
                    <span style={{ backgroundColor: '#FEF2F2', color: '#DC2626' }} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold">
                      <i className="fa-solid fa-arrow-trend-up text-[8px]"></i>+{otDelta.toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span style={{ color: '#DC2626' }} className="font-mono text-lg font-black">{kpi.otStaffCount}</span>
                    <span className="text-[10px] text-slate-400 font-mono truncate">active</span>
                  </div>
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">Workshop &amp; delivery peak</p>
                </div>

                {/* 4. Headcount */}
                <div
                  onClick={() => handleCellDrilldown(scopeEmps, `Workforce · ${scopeName}`, `Active Staff Roster (${kpi.totalStaff} staff)`, { branchName: scopeName, categoryKey: 'TOTAL', categoryLabel: 'Total Headcount' })}
                  title={`${scopeName} Headcount: ${kpi.totalStaff} total on-roll staff members (${kpi.newJoinersCount} new joiners) · Click to view active roster`}
                  style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA' }}
                  className="group p-2.5 rounded-xl hover:border-red-500 hover:bg-red-50/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-150 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-[10.5px] font-bold text-slate-600 truncate">Headcount</span>
                    <span style={{ backgroundColor: '#FEF2F2', color: '#991B1B' }} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold">
                      <i className="fa-solid fa-user-plus text-[8px]"></i>{joinerDelta} net
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-lg font-black text-slate-900">{kpi.totalStaff}</span>
                    <span className="text-[10px] text-slate-400 font-mono truncate">staff</span>
                  </div>
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">{scopeName}</p>
                </div>
              </div>

              {/* All Locations Velocity Breakdown Matrix */}
              {showMomMatrix && (
                <div id="mom-location-matrix" style={{ borderTop: '1px solid #FEE2E2' }} className="mt-3 pt-2.5 overflow-x-auto custom-scrollbar">
                  <div className="flex items-center justify-between flex-wrap gap-2 mb-2 select-none">
                    <div style={{ color: '#991B1B' }} className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider">
                      <i style={{ color: '#DC2626' }} className="fa-solid fa-chart-simple text-[11px]"></i>
                      <span>HISTORICAL VELOCITY MATRIX ACROSS ALL {facilities.length} LOCATIONS</span>
                    </div>
                    <span className="text-[10px] text-slate-500">
                      Hover over any metric or header for calculation details - Click to drill down
                    </span>
                  </div>

                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr style={{ backgroundColor: '#FEF2F2', borderBottom: '1px solid #FECACA', color: '#991B1B' }} className="text-[9px] uppercase font-extrabold">
                        <th className="py-1 px-2 text-left">LOCATION</th>
                        <th className="py-1 px-2 text-right">STAFF (% SHARE)</th>
                        <th className="py-1 px-2 text-right">PRESENTEEISM (MTD)</th>
                        <th className="py-1 px-2 text-right">LATE ARRIVALS</th>
                        <th className="py-1 px-2 text-right">OT STAFF</th>
                        <th className="py-1 px-2 text-center">VELOCITY HEALTH</th>
                        <th className="py-1 px-2 text-right">ACTION</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {facilities.map((fac) => {
                        const facKpi = calcVelocityMetrics(fac.employees, currentActiveDay);
                        const staffPct = totalStaff > 0 ? ((facKpi.totalStaff / totalStaff) * 100).toFixed(1) : 0;
                        const isAct = selectedMomLocSlot === fac.slot;

                        const statusBadge = facKpi.presRate >= 95 ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold font-mono bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/20" title={`${fac.name}: High Velocity (≥95% Presenteeism)`}>
                            <i className="fa-solid fa-arrow-trend-up text-[8px]"></i>High Velocity
                          </span>
                        ) : facKpi.presRate >= 85 ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold font-mono bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-500/20" title={`${fac.name}: Stable Velocity (85–94% Presenteeism)`}>
                            <i className="fa-solid fa-check text-[8px]"></i>Stable Velocity
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold font-mono bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/20" title={`${fac.name}: Attendance Alert (<85% Presenteeism)`}>
                            <i className="fa-solid fa-triangle-exclamation text-[8px]"></i>Monitor
                          </span>
                        );

                        return (
                          <tr
                            key={fac.code}
                            className={`border-b border-slate-100 dark:border-white/5 hover:bg-red-50/45 dark:hover:bg-white/[0.02] transition-colors ${isAct ? 'bg-red-50/60 font-semibold' : ''
                              }`}
                          >
                            <td className="py-2 px-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setSelectedMomLocSlot(isAct ? 0 : fac.slot)}
                                className="inline-flex items-center gap-1.5 text-left group cursor-pointer"
                              >
                                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300">
                                  {fac.code}
                                </span>
                                <span className="text-[11px] font-bold text-slate-800 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                                  {fac.name}
                                </span>
                              </button>
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleCellDrilldown(fac.employees, `${fac.name} · Staff`, `${facKpi.totalStaff} staff`)}
                                className="hover:text-indigo-600 hover:underline cursor-pointer"
                              >
                                {facKpi.totalStaff} <span className="text-[9.5px] text-slate-400 font-normal">({staffPct}%)</span>
                              </button>
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-[11px] text-slate-900 dark:text-white whitespace-nowrap">
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">{facKpi.presRate.toFixed(1)}%</span>
                              <span className="text-[9.5px] text-slate-400 ml-1">({facKpi.totalPresentShifts} shifts)</span>
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-[11px] whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openTopMoversDrill(fac.employees, fac.name, TOP_METRICS[0])}
                                className="hover:underline text-right group cursor-pointer"
                              >
                                <span className="font-bold text-amber-600 dark:text-amber-400">{facKpi.totalLateIncidents}</span>
                                <span className="text-[9.5px] text-slate-400 font-normal ml-0.5">lates</span>
                                <div className="text-[9px] text-slate-400 dark:text-slate-500 font-normal leading-tight">
                                  ({facKpi.lateStaffCount} staff &middot; {facKpi.lateRate.toFixed(1)}%)
                                </div>
                              </button>
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-[11px] text-indigo-600 dark:text-indigo-400 whitespace-nowrap font-bold">
                              {facKpi.otStaffCount}
                            </td>
                            <td className="py-2 px-2 text-center whitespace-nowrap">
                              {statusBadge}
                            </td>
                            <td className="py-2 px-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openModal('facilityRosterModal', {
                                  employees: fac.employees,
                                  facilityName: fac.name,
                                  facilityCode: fac.code,
                                  isAllStaff: false
                                })}
                                title={`Open roster for ${fac.name}`}
                                style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA', color: '#991B1B' }}
                                className="px-2.5 py-0.5 rounded-lg text-[10px] font-bold hover:bg-red-100/70 transition cursor-pointer shadow-2xs"
                              >
                                <i style={{ color: '#DC2626' }} className="fa-solid fa-arrow-up-right-from-square mr-1 text-[8.5px]"></i>Roster
                              </button>
                            </td>
                          </tr>
                        );
                      })}

                      {/* Total Enterprise Summary Row */}
                      <tr className="bg-slate-50/80 dark:bg-black/20 font-bold border-t-2 border-slate-200 dark:border-white/10">
                        <td className="py-1.5 px-2 text-[11px] text-slate-900 dark:text-white whitespace-nowrap flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-indigo-600"></span>
                          <span>All Facilities ({facilities.length} Locations)</span>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-[11px] text-slate-900 dark:text-white whitespace-nowrap">
                          {enterpriseKpi.totalStaff} <span className="text-[9.5px] text-slate-400 font-normal">(100%)</span>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-[11px] text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                          {enterpriseKpi.presRate.toFixed(1)}% <span className="text-[9.5px] text-slate-400 ml-1">({enterpriseKpi.totalPresentShifts} shifts)</span>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-[11px] text-amber-600 dark:text-amber-400 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openTopMoversDrill(allRosterEmployees, 'All Facilities', TOP_METRICS[0])}
                            className="hover:underline text-right group cursor-pointer"
                          >
                            <span className="font-bold">{enterpriseKpi.totalLateIncidents}</span>
                            <span className="text-[9.5px] text-slate-400 font-normal ml-0.5">lates</span>
                            <div className="text-[9px] text-slate-400 dark:text-slate-500 font-normal leading-tight">
                              ({enterpriseKpi.lateStaffCount} staff &middot; {enterpriseKpi.lateRate.toFixed(1)}%)
                            </div>
                          </button>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-[11px] text-indigo-600 dark:text-indigo-400 whitespace-nowrap font-bold">
                          {enterpriseKpi.otStaffCount}
                        </td>
                        <td className="py-2.5 px-2 text-center whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold font-mono bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300">
                            Consolidated
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openModal('facilityRosterModal', {
                              employees: allRosterEmployees,
                              facilityName: 'All Facilities',
                              facilityCode: 'ALL',
                              isAllStaff: true
                            })}
                            style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                            className="px-2.5 py-0.5 rounded-lg text-[10px] font-bold hover:opacity-90 transition cursor-pointer shadow-2xs"
                          >
                            All Staff
                          </button>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        );
      })()}

      {/* ================= TOP MOVERS · MTD (HIDDEN BY DEFAULT - APPEARS ON CLICK) ================= */}
      {isTopMoversExpanded && (
        <section id="exec-top-movers" className="shrink-0 px-3 md:px-6 pt-1 pb-0.5 transition-all duration-300">
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1.5px solid #FECACA',
              borderTop: '3px solid #DC2626',
              boxShadow: '0 10px 28px -12px rgba(220, 38, 38, 0.14)'
            }}
            className="rounded-2xl px-3.5 py-2.5"
          >
            {/* Header Line */}
            <div className="flex items-center gap-2 mb-1.5 select-none">
              <span style={{ backgroundColor: '#DC2626' }} className="w-2 h-2 rounded-full live-dot"></span>
              <h2 style={{ color: '#0F172A' }} className="text-[10px] font-black uppercase tracking-[0.14em]">
                TOP MOVERS &middot; MONTH - TO - DATE
              </h2>
              <span className="text-[9px] text-slate-500 font-medium ml-auto hidden sm:inline">
                <i style={{ color: '#DC2626' }} className="fa-solid fa-hand-pointer mr-1"></i>
                Unique Staff (Total MTD Incidents) &middot; click a number for ranked staff
              </span>
              <button
                type="button"
                onClick={toggleTopMovers}
                style={{ color: '#DC2626' }}
                className="hover:opacity-75 ml-2 cursor-pointer transition"
                title="Hide Top Movers"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            {/* Dynamic Calculated Grid Table */}
            <div id="top-movers-grid" className="overflow-x-auto pb-0.5 custom-scrollbar">
              <table className="w-full border-collapse">
                <thead>
                  <tr style={{ backgroundColor: '#FEF2F2', borderBottom: '1px solid #FECACA' }}>
                    <th
                      style={{ color: '#991B1B' }}
                      className="text-left py-1.5 px-2 font-extrabold uppercase tracking-wide text-[8.5px] whitespace-nowrap cursor-help leading-tight"
                      title={`MTD leaderboard metrics showing Unique Staff Count and Total Incidents in brackets: unique (total) for ${curMonth.short}`}
                    >
                      METRIC &middot; UNIQUE (TOTAL MTD)
                    </th>
                    {facilities.map((f) => (
                      <th
                        key={f.code}
                        style={{ color: '#991B1B' }}
                        className="px-2 py-1.5 font-extrabold text-[8.5px] uppercase cursor-help text-center leading-tight"
                        title={`${f.name}: Unique Staff (Total Incidents)`}
                      >
                        <span className="inline-block max-w-[95px] truncate align-bottom">
                          {f.name}
                        </span>
                      </th>
                    ))}
                    <th
                      style={{ color: '#DC2626' }}
                      className="px-2 py-1.5 font-black text-[8.5px] uppercase cursor-help text-center leading-tight"
                      title={`All facilities combined total: Unique Staff (Total Incidents) for month of ${curMonth.short}`}
                    >
                      TOTAL
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {topMoversRows.map(({ metric: m, totalRanked, totalHitsAll, byFacility }) => (
                    <tr
                      key={m.key}
                      className="border-t border-slate-100 dark:border-white/5 hover:bg-slate-50/50 dark:hover:bg-white/[0.02] transition"
                    >
                      <td className="py-1 pr-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span className={`w-1.5 h-1.5 rounded-full ${m.dotColor} shrink-0`}></span>
                          <span className="font-semibold text-slate-700 dark:text-slate-200 text-[10px] leading-tight">
                            {m.label}
                          </span>
                        </span>
                      </td>

                      {byFacility.map((facCell) => (
                        <td key={facCell.code} className="px-2 py-1 text-center">
                          {facCell.count === 0 ? (
                            <span
                              className="text-slate-300 dark:text-slate-600 font-mono text-[10px] inline-block text-center w-full"
                              title={`${facCell.name}: 0 unique staff, 0 total ${m.reason}`}
                            >
                              0 (0)
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openTopMoversDrill(facCell.employees, facCell.name, m, facCell.ranked)}
                              className={`min-w-[34px] px-2 py-0.5 rounded font-mono font-bold text-[10px] leading-tight cursor-pointer hover:scale-105 hover:ring-2 hover:ring-red-400 transition-all duration-150 active:scale-95 inline-flex items-center justify-center ${m.badgeStyle}`}
                              title={`${facCell.name}: ${facCell.count} unique staff with ${m.reason} (${facCell.totalHits} total ${m.reason}) · Click to view ranked staff breakdown`}
                            >
                              <span>{facCell.count} ({facCell.totalHits})</span>
                            </button>
                          )}
                        </td>
                      ))}

                      <td className="px-2 py-1 text-center">
                        {totalRanked.length === 0 ? (
                          <span className="text-slate-300 dark:text-slate-600 font-mono text-[10px] inline-block text-center w-full">
                            0 (0)
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openTopMoversDrill(allRosterEmployees, 'All Facilities', m, totalRanked)}
                            className={`min-w-[34px] px-2 py-0.5 rounded font-mono font-bold text-[10px] leading-tight cursor-pointer transition active:scale-95 inline-flex items-center justify-center ${m.badgeStyle}`}
                            title={`All Facilities: ${totalRanked.length} unique staff with ${m.reason} (${totalHitsAll} total ${m.reason}) · Click to view ranked staff breakdown`}
                          >
                            <span>{totalRanked.length} ({totalHitsAll})</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* ================= SUB-VIEW 3B: SCROLLABLE ALL LOCATIONS CONSECUTIVE ================= */}
      <main id="view-exec-opt2" className="flex-1 p-3 md:px-6 flex flex-col gap-3.5 max-w-[100vw] pb-20">
        {/* 1. MASTER ENTERPRISE CONSOLIDATED SECTION */}
        <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/90 dark:border-white/10 shadow-xs flex flex-col shrink-0 overflow-hidden">
          <div className="sticky top-0 z-20 px-4 py-1.5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-gradient-to-r from-indigo-50/95 via-white/95 to-white/95 dark:from-[#181D2E]/95 dark:to-slate-900/95 backdrop-blur-md rounded-t-xl">
            <div className="flex items-center space-x-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 ring-2 ring-indigo-500/20"></span>
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                MASTER ENTERPRISE CONSOLIDATED
              </h2>
              <span
                id="l-master-sum"
                className="text-[10px] px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold font-mono"
              >
                {facilities.length} {facilities.length === 1 ? 'FACILITY' : 'FACILITIES'} &bull; {totalStaff} STAFF
              </span>
            </div>
          </div>

          {renderMusterTable(allRosterEmployees, 'Master Enterprise Consolidated', 'ALL', 0, true)}
        </section>

        {/* 2. CONSECUTIVE FACILITY SECTIONS */}
        {facilities.map((fac, idx) => (
          <section
            key={fac.code}
            id={`section-exec-l${fac.slot}`}
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/90 dark:border-white/10 shadow-xs flex flex-col shrink-0 overflow-hidden"
          >
            <div className="sticky top-0 z-20 px-4 py-1.5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50/95 dark:bg-[#151D2A]/95 backdrop-blur-md rounded-t-xl">
              <div className="flex items-center space-x-2.5">
                <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                  {fac.name}
                </h2>
                <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 font-bold">
                  {fac.badge}
                </span>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Staff: {fac.staff}
              </span>
            </div>

            {renderMusterTable(fac.employees, fac.name, fac.code, idx + 1, false)}
          </section>
        ))}
      </main>
    </div>
  );
}
