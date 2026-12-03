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
    dotColor: 'bg-emerald-500',
    dotHex: '#10B981'
  },
  {
    key: 'ABSENT',
    label: 'Absents',
    color: 'text-rose-700 dark:text-rose-300',
    badgeBg: 'bg-rose-50 dark:bg-rose-950/40 border border-rose-200/60 dark:border-rose-800/40',
    dotColor: 'bg-rose-500',
    dotHex: '#F43F5E'
  },
  {
    key: 'LATE',
    label: 'Lates',
    color: 'text-amber-700 dark:text-amber-300',
    badgeBg: 'bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/40',
    dotColor: 'bg-amber-500',
    dotHex: '#F59E0B'
  },
  {
    key: 'MISSING',
    label: 'Missing Punch',
    color: 'text-indigo-700 dark:text-indigo-300',
    badgeBg: 'bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-800/40',
    dotColor: 'bg-indigo-500',
    dotHex: '#6366F1'
  },
  {
    key: 'EARLY',
    label: 'Early Goers',
    color: 'text-orange-700 dark:text-orange-300',
    badgeBg: 'bg-orange-50 dark:bg-orange-950/40 border border-orange-200/60 dark:border-orange-800/40',
    dotColor: 'bg-orange-500',
    dotHex: '#F97316'
  },
  {
    key: 'HALF_DAY',
    label: 'Half Day',
    color: 'text-blue-700 dark:text-blue-300',
    badgeBg: 'bg-blue-50 dark:bg-blue-950/40 border border-blue-200/60 dark:border-blue-800/40',
    dotColor: 'bg-blue-500',
    dotHex: '#3B82F6'
  },
  {
    key: 'LEAVE',
    label: 'Leave',
    color: 'text-purple-700 dark:text-purple-300',
    badgeBg: 'bg-purple-50 dark:bg-purple-950/40 border border-purple-200/60 dark:border-purple-800/40',
    dotColor: 'bg-purple-500',
    dotHex: '#9333EA'
  },
  {
    key: 'NEWLY',
    label: 'Newly Joined',
    color: 'text-cyan-700 dark:text-cyan-300',
    badgeBg: 'bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200/60 dark:border-cyan-800/40',
    dotColor: 'bg-cyan-500',
    dotHex: '#06B6D4'
  },
  {
    key: 'OT',
    label: 'Overtime (staff)',
    color: 'text-sky-700 dark:text-sky-300',
    badgeBg: 'bg-sky-50 dark:bg-sky-950/40 border border-sky-200/60 dark:border-sky-800/40',
    dotColor: 'bg-sky-500',
    dotHex: '#0EA5E9'
  },
  {
    key: 'TERMINATED',
    label: 'Left / Terminated',
    color: 'text-red-700 dark:text-red-300',
    badgeBg: 'bg-red-50 dark:bg-red-950/40 border border-red-200/60 dark:border-red-800/40',
    dotColor: 'bg-red-600',
    dotHex: '#DC2626'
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
          <thead className="bg-white dark:bg-[#151D2A] shadow-xs" style={{ borderBottom: '2px solid #B91C1C' }}>
            <tr className="h-11 min-h-[44px]">
              <th
                className="w-56 sticky left-0 z-30 bg-white dark:bg-[#151D2A] text-left px-3.5 py-2 font-sans font-extrabold text-slate-600 dark:text-white border-r border-slate-200 dark:border-white/10 text-xs align-middle"
                style={{ borderBottom: '2px solid #B91C1C' }}
              >
                <span className="truncate block tracking-wider uppercase">OPERATIONAL METRIC</span>
              </th>

              {Array.from({ length: totalDays }, (_, i) => i + 1).map(d => {
                const dayName = daysOfWeek[(d - 1) % 7];
                const isSun = sundays.includes(d);
                const isToday = d === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year;
                const isFuture = isFutureDate(yearToUse, selectedMonthIdx, d);

                let thStyle = { backgroundColor: '#FFFFFF', borderBottom: '2px solid #B91C1C' };
                let dayStyle = { color: '#475569' };
                let numStyle = { color: '#0F172A' };

                if (isToday) {
                  thStyle = { backgroundColor: '#DC2626', borderBottom: '2px solid #991B1B' };
                  dayStyle = { color: '#FFFFFF' };
                  numStyle = { color: '#FFFFFF' };
                } else if (isFuture) {
                  thStyle = { backgroundColor: '#F8FAFC', borderBottom: '2px solid #B91C1C' };
                  dayStyle = { color: '#94A3B8' };
                  numStyle = { color: '#94A3B8' };
                } else if (isSun) {
                  thStyle = { backgroundColor: '#FFF5F5', borderBottom: '2px solid #B91C1C' };
                  dayStyle = { color: '#DC2626' };
                  numStyle = { color: '#B91C1C' };
                }

                return (
                  <th
                    key={d}
                    className="w-10 px-0.5 py-1.5 font-sans border-r border-slate-100 dark:border-white/10"
                    style={thStyle}
                  >
                    <div className="flex flex-col items-center justify-center gap-0.5">
                      <span
                        className={`text-[9.5px] uppercase tracking-wider leading-tight ${isToday ? 'font-extrabold' : 'font-bold'}`}
                        style={dayStyle}
                      >
                        {dayName}
                      </span>
                      <span
                        className={`${isToday ? 'font-black' : 'font-bold'} text-[12px] font-mono leading-tight`}
                        style={numStyle}
                      >
                        {d}
                      </span>
                    </div>
                  </th>
                );
              })}

              <th
                className="w-16 sticky right-14 z-20 text-right px-2.5 py-2 font-sans font-extrabold text-xs cursor-help align-middle"
                style={{
                  backgroundColor: '#FFF5F5',
                  color: '#991B1B',
                  borderLeft: '2px solid #DC2626',
                  borderBottom: '2px solid #B91C1C'
                }}
                title="Month-to-Date total count"
              >
                MTD
              </th>
              <th
                className="w-14 sticky right-0 z-20 bg-white dark:bg-[#151D2A] text-right pr-3 py-2 font-sans font-bold text-slate-600 dark:text-slate-300 text-xs cursor-help align-middle"
                style={{ borderBottom: '2px solid #B91C1C' }}
                title="Month-to-Date capacity %"
              >
                %
              </th>
            </tr>
          </thead>

          {/* Table Body */}
          <tbody className="divide-y divide-slate-100 dark:divide-white/5 bg-white dark:bg-slate-900">
            {/* ROW 1: TOTAL EMPLOYEES */}
            <tr className="h-6 bg-white dark:bg-white/[0.03] hover:bg-red-50/40 transition-colors">
              <td className="w-56 sticky left-0 z-10 bg-white dark:bg-[#111725] text-left px-3 font-sans text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-white/10 text-[11.5px] whitespace-nowrap">
                <div className="flex items-center justify-between gap-2 w-full">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 shrink-0" style={{ backgroundColor: '#64748B', borderRadius: '3px', display: 'inline-block' }}></span>
                    <span className="font-black text-[12px] tracking-tight truncate uppercase">Total Employees</span>
                  </div>
                  {isMaster ? (
                    <span
                      className="shrink-0 text-[9px] px-2 py-0.5 rounded-full font-mono font-bold tracking-wide"
                      style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                    >
                      ALL
                    </span>
                  ) : (
                    <span
                      className="shrink-0 text-[9px] px-2 py-0.5 rounded-full font-mono font-bold tracking-wide"
                      style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                    >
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
                    <td
                      key={d}
                      className="w-10 px-0.5 py-0.5 text-center"
                      style={{ backgroundColor: isToday ? '#FEF2F2' : '#FFFFFF' }}
                    >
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

                return (
                  <td
                    key={d}
                    className="w-10 px-0.5 py-0.5 text-center cursor-pointer hover:bg-red-50/70 transition-colors"
                    style={{ backgroundColor: isToday ? '#FEF2F2' : '#FFFFFF' }}
                    onClick={() => handleCellDrilldown(dayTotalEmps, `${scopeTitle} - Total Employees`, `Day ${d}`, { dayNum: d, branchName: scopeTitle, categoryKey: 'TOTAL', categoryLabel: 'Total Employees', mtdEmployees: scopeEmps })}
                    title={`${scopeTitle} · Total Employees on Day ${d} (Click to drill down)`}
                  >
                    <span className="inline-flex items-center justify-center min-w-[28px] h-[20px] px-1.5 rounded bg-slate-50 dark:bg-black/40 ring-1 ring-slate-200 dark:ring-white/15 text-slate-900 dark:text-slate-100 font-mono font-black text-[11.5px] hover:scale-110 hover:ring-2 hover:ring-red-500 hover:shadow-xs transition-all duration-150">
                      {dayTotal}
                    </span>
                  </td>
                );
              })}

              <td
                className="w-16 sticky right-14 z-10 text-right px-2 font-black text-slate-900 dark:text-white text-[11px] font-mono cursor-pointer hover:bg-red-50 hover:text-red-700 transition-colors"
                style={{ backgroundColor: '#FFF8F8', borderLeft: '2px solid #DC2626' }}
                onClick={() => handleCellDrilldown(scopeEmps, `${scopeTitle} - Total Employees`, 'MTD', { branchName: scopeTitle, categoryKey: 'TOTAL', categoryLabel: 'Total Employees' })}
                title={`${scopeTitle} · Total Employees MTD (Click to drill down)`}
              >
                {totHead.toLocaleString()}
              </td>
              <td className="w-14 sticky right-0 z-10 bg-white dark:bg-[#111725] text-right pr-2.5 font-bold text-slate-600 text-[11px] font-mono">
                100%
              </td>
            </tr>

            {/* ROWS 2-9: OPERATIONAL METRICS */}
            {METRIC_TEMPLATES.map(m => {
              const mtdEmps = getMtdEmployees(scopeEmps, m.key);
              const mtdDistinct = mtdEmps.length;
              const mtdPct = ((mtdDistinct / (totHead || 1)) * 100).toFixed(1) + '%';

              return (
                <tr key={m.key} className="h-6 bg-white hover:bg-red-50/40 dark:hover:bg-white/[0.02] transition-colors">
                  <td className="w-56 sticky left-0 z-10 bg-white dark:bg-slate-900 text-left px-3 font-sans font-semibold text-slate-800 dark:text-slate-100 border-r border-slate-200 dark:border-white/10 text-[11.5px] whitespace-nowrap">
                    <div className="flex items-center justify-between gap-2 w-full">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2 h-2 shrink-0" style={{ backgroundColor: m.dotHex, borderRadius: '3px', display: 'inline-block' }}></span>
                        <span className="font-bold text-[11.5px] tracking-tight truncate uppercase">{m.label}</span>
                      </div>
                      {isMaster ? (
                        <span
                          className="shrink-0 text-[9px] px-2 py-0.5 rounded-full font-mono font-bold tracking-wide"
                          style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                        >
                          ALL
                        </span>
                      ) : (
                        <span
                          className="shrink-0 text-[9px] px-2 py-0.5 rounded-full font-mono font-bold tracking-wide"
                          style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                        >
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
                        <td
                          key={d}
                          className="w-10 px-0.5 py-0.5 text-center"
                          style={{ backgroundColor: isToday ? '#FEF2F2' : '#FFFFFF' }}
                        >
                          <span className="text-slate-300 dark:text-slate-700 font-mono text-[10.5px]">-</span>
                        </td>
                      );
                    }

                    const val = (dayCounts[m.key] && dayCounts[m.key][d]) || 0;

                    if (val === 0 && !scopeHasData) {
                      return (
                        <td
                          key={d}
                          className="w-10 px-0.5 py-0.5 text-center"
                          style={{ backgroundColor: isToday ? '#FEF2F2' : '#FFFFFF' }}
                        >
                          <span className="text-slate-300 dark:text-slate-600 font-mono text-[10px]">-</span>
                        </td>
                      );
                    }

                    return (
                      <td
                        key={d}
                        className="w-10 px-0.5 py-0.5 text-center cursor-pointer hover:bg-red-50/70 transition-colors"
                        style={{ backgroundColor: isToday ? '#FEF2F2' : '#FFFFFF' }}
                        onClick={() => handleCellDrilldown(getDayEmployees(scopeEmps, m.key, d), `${scopeTitle} - ${m.label}`, `Day ${d}`, { dayNum: d, branchName: scopeTitle, categoryKey: m.key, categoryLabel: m.label, mtdEmployees: getMtdEmployees(scopeEmps, m.key) })}
                        title={`${scopeTitle} · ${m.label} on Day ${d} (Click to drill down)`}
                      >
                        <div
                          className={`inline-flex items-center justify-center min-w-[28px] h-[20px] px-1.5 rounded ${m.badgeBg} ${m.color} font-mono font-bold text-[11.5px] hover:scale-110 hover:ring-2 hover:ring-red-500 hover:shadow-xs transition-all duration-150`}
                          style={isToday ? { boxShadow: '0 0 0 1.5px #FCA5A5' } : undefined}
                        >
                          {val}
                        </div>
                      </td>
                    );
                  })}

                  <td
                    className="w-16 sticky right-14 z-10 text-right px-2 font-black text-[11px] font-mono cursor-pointer hover:bg-red-50 transition-colors"
                    style={{ backgroundColor: '#FFF8F8', borderLeft: '2px solid #DC2626' }}
                    onClick={() => handleCellDrilldown(mtdEmps, `${scopeTitle} - ${m.label}`, 'MTD', { branchName: scopeTitle, categoryKey: m.key, categoryLabel: m.label, mtdEmployees: mtdEmps })}
                    title={`${scopeTitle} · ${m.label} MTD (Click to drill down)`}
                  >
                    <span className={`${m.color}`}>{mtdDistinct}</span>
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

            {/* Right: Visibility Toggle for Top movers */}
            <div className="flex items-center gap-2">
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
        <section
          className="bg-white dark:bg-slate-900 rounded-xl shadow-xs flex flex-col shrink-0 overflow-hidden"
          style={{ border: '1px solid #FECACA', boxShadow: '0 4px 16px -6px rgba(185, 28, 28, 0.12)' }}
        >
          <div
            className="sticky top-0 z-20 px-4 py-2 flex items-center justify-between rounded-t-xl"
            style={{
              background: 'linear-gradient(90deg, #991B1B 0%, #DC2626 48%, #B91C1C 100%)',
              borderBottom: '1px solid #991B1B'
            }}
          >
            <div className="flex items-center space-x-2.5">
              <h2 className="text-xs font-black uppercase tracking-wider text-white">
                MASTER ENTERPRISE CONSOLIDATED
              </h2>
              <span
                id="l-master-sum"
                className="text-[10px] px-2.5 py-0.5 rounded-full font-bold font-mono"
                style={{ backgroundColor: '#FFFFFF', color: '#B91C1C' }}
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
            className="bg-white dark:bg-slate-900 rounded-xl shadow-xs flex flex-col shrink-0 overflow-hidden"
            style={{ border: '1px solid #FECACA', boxShadow: '0 2px 10px -4px rgba(185, 28, 28, 0.08)' }}
          >
            <div
              className="sticky top-0 z-20 px-4 py-1.5 flex items-center justify-between rounded-t-xl"
              style={{
                background: 'linear-gradient(90deg, #FEF2F2 0%, #FFFFFF 65%)',
                borderBottom: '1px solid #FECACA'
              }}
            >
              <div className="flex items-center space-x-2.5">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: '#DC2626' }}></span>
                <h2 className="text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wide">
                  {fac.name}
                </h2>
                <span
                  className="text-[10px] px-2.5 py-0.5 rounded-full font-bold font-mono"
                  style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                >
                  {fac.badge}
                </span>
              </div>
              <span className="text-xs font-mono font-semibold" style={{ color: '#991B1B' }}>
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
