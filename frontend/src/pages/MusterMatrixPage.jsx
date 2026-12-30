// Full 31-Day Department Sheet Matrix matching dashboard-v1.html lines 2524-2710 and 11907-12290

import React, { useState, useMemo, useRef, useCallback } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useModal } from '../context/ModalContext';
import { useAuth } from '../context/AuthContext';
import { useRules } from '../context/RulesContext';
import { usePreferences } from '../context/PreferencesContext';
import { MONTHS, CURRENT_YEAR, ACTIVE_MONTH_IDX, YASH_DEPT_MATRIX_REQUESTS_KEY } from '../utils/constants';
import {
  getCalendarDaysInfo,
  isCellLockedForEdit,
  getEmployeeKey,
  getIstCurrentDate,
  isFutureDate,
  isPreJoiningDate,
  isEmployeeNewJoiner,
  isEmployeeInactive,
  normalizeLeftDateIso,
  formatMasterDate,
  isPostExitDate,
  isEmployeeHiddenInMonth,
  resolveCellAttendanceStatus
} from '../utils/dateHelpers';
import { exportDepartmentMatrixToExcel, canExportData } from '../utils/excelService';
import { isSpecialShiftObj, parseShiftStringHours } from '../utils/shiftHelpers';
import { resolveMonthlyWoCap } from '../utils/attendanceCalculations';
import SpecialShiftTag from '../components/common/SpecialShiftTag';
import ModalPortal from '../components/common/ModalPortal';

function getStatusBg(code) {
  const c = String(code || '').toUpperCase().trim();
  if (!c || c === '-') return 'text-slate-300 dark:text-slate-700 bg-white dark:bg-slate-900 border-transparent';
  if (c === 'P') {
    return 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 font-bold border-transparent';
  }
  if (c.startsWith('LT')) return 'yh-status-lt';
  if (c.startsWith('EG')) return 'yh-status-eg';
  if (c === 'HD' || c === 'SE') return 'yh-status-hd';
  if (c === 'H') return 'yh-status-h';
  if (c === 'WO' || c === 'SWO') return 'yh-status-wo';
  if (c === 'HWO') return 'yh-status-hwo';
  if (c === 'LA') return 'yh-status-la';
  if (c === 'A' || c === 'LOP') return 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/40 font-black';
  if (c === 'MP') return 'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/40 font-bold';
  if (c === 'PL' || c === 'CL' || c === 'SL' || c === 'EL' || c === 'L' || c === 'LEAVE') {
    return 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200/70 dark:border-purple-800/40 font-bold';
  }
  if (c === 'HDL') {
    return 'yh-status-hdl';
  }
  if (c === 'LEFT') {
    return 'bg-slate-100/90 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 border border-slate-200/80 dark:border-white/10 font-bold';
  }
  return 'bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-slate-200 border border-slate-200/60 dark:border-white/10 font-bold';
}

function fmtShiftClock(val) {
  const s = String(val || '').trim();
  const m = s.match(/^(\d{1,2}:\d{2})(?::\d{2})?$/);
  return m ? m[1] : s;
}

function extractEmpShiftTimings(emp, dayDetail, orgShifts = []) {
  if (!emp) return [];
  const shiftById = new Map();
  (Array.isArray(orgShifts) ? orgShifts : []).forEach((s) => {
    const sid = s?.shift_id || s?.shiftId;
    if (sid) shiftById.set(sid, s);
  });

  const matchedId = dayDetail?.shiftInfo?.shiftId || '';
  const results = [];
  const seenIds = new Set();

  if (Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 0) {
    const sorted = [...emp.assignedShifts].sort(
      (a, b) => Number(a?.slotOrder ?? a?.slot_order ?? 99) - Number(b?.slotOrder ?? b?.slot_order ?? 99)
    );
    for (const assign of sorted) {
      const sid = typeof assign === 'string' ? assign : (assign?.shiftId || assign?.shift_id || '');
      if (!sid || seenIds.has(sid)) continue;
      seenIds.add(sid);
      const def = shiftById.get(sid);
      const start = fmtShiftClock(def?.start_time || def?.startTime || assign?.start_time || assign?.startTime);
      const end = fmtShiftClock(def?.end_time || def?.endTime || assign?.end_time || assign?.endTime);
      if (start && end) {
        const spanHrs = def ? null : parseShiftStringHours(`${start} - ${end}`);
        results.push({
          id: sid,
          label: `${start} - ${end}`,
          isMatched: Boolean(matchedId && sid === matchedId),
          isSpecial: def ? isSpecialShiftObj(def) : (spanHrs !== null && Math.abs(spanHrs - 9) > 0.01)
        });
      }
      if (results.length >= 3) break;
    }
  }

  if (results.length === 0) {
    const singleId = emp.assignedShiftId || emp.assigned_shift_id || '';
    const singleDef = singleId ? shiftById.get(singleId) : null;
    if (singleDef) {
      const start = fmtShiftClock(singleDef.start_time || singleDef.startTime);
      const end = fmtShiftClock(singleDef.end_time || singleDef.endTime);
      if (start && end) {
        results.push({
          id: singleId,
          label: `${start} - ${end}`,
          isMatched: Boolean(matchedId && singleId === matchedId),
          isSpecial: isSpecialShiftObj(singleDef)
        });
      }
    }
  }

  if (results.length === 0 && dayDetail?.shiftInfo) {
    const start = fmtShiftClock(dayDetail.shiftInfo.start || dayDetail.shiftInfo.start_time);
    const end = fmtShiftClock(dayDetail.shiftInfo.end || dayDetail.shiftInfo.end_time);
    if (start && end) {
      const matchedDef = matchedId ? shiftById.get(matchedId) : null;
      const spanHrs = matchedDef ? null : parseShiftStringHours(`${start} - ${end}`);
      results.push({
        id: matchedId || 'day-shift',
        label: `${start} - ${end}`,
        isMatched: true,
        isSpecial: matchedDef ? isSpecialShiftObj(matchedDef) : (spanHrs !== null && Math.abs(spanHrs - 9) > 0.01)
      });
    }
  }

  if (results.length === 0 && emp.shift) {
    const clean = String(emp.shift).trim();
    if (clean && clean !== '-' && clean !== '--') {
      const spanHrs = parseShiftStringHours(clean);
      results.push({
        id: 'emp-shift',
        label: clean,
        isMatched: false,
        isSpecial: spanHrs !== null && Math.abs(spanHrs - 9) > 0.01
      });
    }
  }

  return results.slice(0, 3);
}

const MUSTER_DIMS_DESKTOP = {
  small: {
    sl: 30, id: 50, name: 134, desig: 96, day: 36, rowHeight: 22, cellMinHeight: 20, headerHeight: 40,
    summary: { lates: 64, latCut: 54, la: 38, se: 38, halfDays: 54, absent: 48, otHrs: 48, netDays: 62 }
  },
  standard: {
    sl: 32, id: 56, name: 146, desig: 104, day: 42, rowHeight: 24, cellMinHeight: 22, headerHeight: 44,
    summary: { lates: 72, latCut: 60, la: 42, se: 42, halfDays: 60, absent: 54, otHrs: 54, netDays: 70 }
  },
  comfort: {
    sl: 38, id: 64, name: 172, desig: 122, day: 52, rowHeight: 29, cellMinHeight: 27, headerHeight: 50,
    summary: { lates: 82, latCut: 72, la: 50, se: 50, halfDays: 72, absent: 64, otHrs: 64, netDays: 82 }
  },
  large: {
    sl: 44, id: 74, name: 198, desig: 140, day: 62, rowHeight: 34, cellMinHeight: 32, headerHeight: 56,
    summary: { lates: 94, latCut: 80, la: 56, se: 56, halfDays: 80, absent: 74, otHrs: 72, netDays: 92 }
  }
};

const MUSTER_DIMS_MOBILE = {
  small: {
    id: 44, name: 112, day: 32, rowHeight: 22, cellMinHeight: 20, headerHeight: 40,
    summary: { lates: 58, latCut: 48, la: 34, se: 34, halfDays: 48, absent: 44, otHrs: 44, netDays: 56 }
  },
  standard: {
    id: 48, name: 122, day: 36, rowHeight: 24, cellMinHeight: 22, headerHeight: 44,
    summary: { lates: 64, latCut: 54, la: 38, se: 38, halfDays: 54, absent: 48, otHrs: 48, netDays: 62 }
  },
  comfort: {
    id: 56, name: 144, day: 46, rowHeight: 29, cellMinHeight: 27, headerHeight: 50,
    summary: { lates: 74, latCut: 64, la: 46, se: 46, halfDays: 64, absent: 58, otHrs: 56, netDays: 72 }
  },
  large: {
    id: 66, name: 164, day: 54, rowHeight: 34, cellMinHeight: 32, headerHeight: 56,
    summary: { lates: 84, latCut: 72, la: 52, se: 52, halfDays: 72, absent: 66, otHrs: 64, netDays: 82 }
  }
};

/** Pre-compute fixed-table widths and sticky left offsets for one readability mode and viewport. */
function buildMusterLayout(dims, isMobile) {
  const slWidth = isMobile ? 0 : dims.sl;
  const idLeft = slWidth;
  const nameLeft = idLeft + dims.id;
  const desigWidth = isMobile ? 0 : dims.desig;
  const desigLeft = nameLeft + dims.name;
  const stickyLeftWidth = slWidth + dims.id + dims.name + desigWidth;
  const { summary } = dims;
  const fixedColumnsWidth =
    stickyLeftWidth +
    summary.lates +
    summary.latCut +
    summary.la +
    summary.se +
    summary.halfDays +
    summary.absent +
    summary.otHrs +
    summary.netDays;

  return {
    dayWidth: dims.day,
    dayStyle: { minWidth: `${dims.day}px`, width: `${dims.day}px` },
    colStyle: { width: `${dims.day}px` },
    cellInnerStyle: { minHeight: `${dims.cellMinHeight}px` },
    rowStyle: { height: `${dims.rowHeight}px` },
    headerRowStyle: { height: `${dims.headerHeight}px` },
    slWidth,
    idWidth: dims.id,
    idLeft,
    nameWidth: dims.name,
    nameLeft,
    desigWidth,
    desigLeft,
    stickyLeftWidth,
    slStyle: { left: '0px', width: `${slWidth}px` },
    idStyle: { left: `${idLeft}px`, width: `${dims.id}px` },
    nameStyle: { left: `${nameLeft}px`, width: `${dims.name}px` },
    desigStyle: { left: `${desigLeft}px`, width: `${desigWidth}px` },
    summary,
    fixedColumnsWidth
  };
}

const MUSTER_LAYOUT_CACHE = {
  desktop: Object.fromEntries(
    Object.entries(MUSTER_DIMS_DESKTOP).map(([mode, dims]) => [mode, buildMusterLayout(dims, false)])
  ),
  mobile: Object.fromEntries(
    Object.entries(MUSTER_DIMS_MOBILE).map(([mode, dims]) => [mode, buildMusterLayout(dims, true)])
  )
};

function getMusterLayout(readabilityMode, isMobile) {
  const bucket = isMobile ? MUSTER_LAYOUT_CACHE.mobile : MUSTER_LAYOUT_CACHE.desktop;
  return bucket[readabilityMode] || bucket.standard;
}

const MusterDayCell = React.memo(function MusterDayCell({
  emp,
  day,
  displayStatus,
  isCellBlank,
  isToday,
  isHighlightedToday,
  isFuture,
  isPreDoj,
  isPostExit,
  isLocked,
  canInlineEdit,
  hasNote,
  cellTitle,
  layout,
  onSelect
}) {
  const handleClick = () => {
    if (!isPreDoj && !isPostExit && !isFuture) onSelect(emp, day);
  };

  return (
    <td
      onClick={handleClick}
      title={cellTitle}
      style={layout.dayStyle}
      className={`muster-cell p-0 text-center border-r border-slate-200/80 dark:border-white/5 transition-colors relative box-border align-middle ${hasNote ? 'yh-note-corner' : ''} ${isFuture || isPreDoj || isPostExit
        ? 'bg-slate-50/30 dark:bg-white/[0.01] cursor-not-allowed select-none'
        : isLocked || !canInlineEdit
          ? 'opacity-90'
          : 'cursor-pointer hover:ring-2 hover:ring-inset hover:ring-red-400/70 hover:z-10'
        } ${isHighlightedToday ? 'ring-2 ring-inset ring-red-600 bg-red-100/80 z-10' : ''} ${isCellBlank
          ? (isToday ? 'bg-red-50/35 dark:bg-rose-950/20' : 'bg-white dark:bg-slate-900')
          : getStatusBg(displayStatus)
        }`}
    >
      {!isCellBlank && (
        <div
          style={layout.cellInnerStyle}
          className="w-full px-0.5 py-0.5 flex items-center justify-center"
        >
          <span className="yh-muster-code font-bold whitespace-nowrap">
            {displayStatus}
          </span>
        </div>
      )}
    </td>
  );
}, (prev, next) => (
  prev.emp === next.emp &&
  prev.day === next.day &&
  prev.displayStatus === next.displayStatus &&
  prev.isCellBlank === next.isCellBlank &&
  prev.isToday === next.isToday &&
  prev.isHighlightedToday === next.isHighlightedToday &&
  prev.isFuture === next.isFuture &&
  prev.isPreDoj === next.isPreDoj &&
  prev.isPostExit === next.isPostExit &&
  prev.isLocked === next.isLocked &&
  prev.canInlineEdit === next.canInlineEdit &&
  prev.hasNote === next.hasNote &&
  prev.cellTitle === next.cellTitle &&
  prev.layout === next.layout &&
  prev.onSelect === next.onSelect
));

const MusterEmployeeRow = React.memo(function MusterEmployeeRow({
  emp,
  empIdx,
  rowId,
  isHighlighted,
  isFlat,
  dayMetaList,
  yearToUse,
  selectedMonthIdx,
  monthYear,
  hidePStatus,
  canInlineEdit,
  isCellLockedForEdit,
  formatCellHoverTitle,
  isMobileView,
  layout,
  onSelectCell,
  onEditEmployee,
  onOpenSummaryDrilldown
}) {
  return (
    <tr
      data-emp-row={rowId}
      style={layout.rowStyle}
      className={`border-b border-slate-200/80 dark:border-white/5 transition group ${isHighlighted
        ? 'bg-indigo-50/90 dark:bg-indigo-950/50 ring-2 ring-inset ring-indigo-500'
        : 'hover:bg-slate-50/70 dark:hover:bg-white/[0.02]'
        }`}
    >
      {!isMobileView && (
        <td style={layout.slStyle} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-1 py-0 text-center font-mono text-[11px] text-slate-400 dark:text-slate-500 border-r border-slate-200 dark:border-white/5 box-border align-middle">
          {isFlat ? empIdx + 1 : (emp.sl || empIdx + 1)}
        </td>
      )}
      <td style={layout.idStyle} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-1 py-0 text-center font-mono text-[11px] font-semibold text-slate-700 dark:text-red-400 border-r border-slate-200 dark:border-white/5 box-border align-middle truncate">
        {emp.punc || '—'}
      </td>
      <td style={layout.nameStyle} className={`sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-2 py-0 font-bold text-slate-900 dark:text-white ${isMobileView ? 'border-r-2 border-slate-300 shadow-[3px_0_8px_-2px_rgba(15,23,42,0.12)]' : 'border-r border-slate-200 dark:border-white/5'} box-border align-middle`}>
        <div className="flex items-center gap-1.5 truncate">
          <button
            type="button"
            onClick={() => onEditEmployee && onEditEmployee(emp)}
            className="text-left font-bold text-slate-900 dark:text-white hover:text-red-600 dark:hover:text-red-400 hover:underline cursor-pointer truncate transition"
            title={emp.desig ? `${emp.name} (${emp.desig}) — Edit Details` : 'Edit Employee Details'}
          >
            {emp.name}
          </button>
          {isEmployeeInactive(emp) && (
            <span
              className="px-1 py-0.2 rounded text-[8.5px] font-extrabold uppercase bg-rose-100 text-rose-700 border border-rose-200 shrink-0"
              title={`Inactive${normalizeLeftDateIso(emp) ? ` • Left: ${formatMasterDate(normalizeLeftDateIso(emp))}` : ''}`}
            >
              LEFT
            </span>
          )}
        </div>
      </td>
      {!isMobileView && (
        <td style={layout.desigStyle} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-2 py-0 text-left text-slate-500 dark:text-slate-400 text-xs truncate border-r-2 border-slate-300 dark:border-white/10 shadow-[4px_0_10px_-2px_rgba(15,23,42,0.06)] box-border align-middle">
          {emp.desig || 'Staff'}
        </td>
      )}

      {dayMetaList.map(({ day, isToday, isFuture }) => {
        const isPreDoj = isPreJoiningDate(emp.doj, yearToUse, selectedMonthIdx, day);
        const isPostExit = isPostExitDate(emp, yearToUse, selectedMonthIdx, day);
        const rawPunch = (emp.days && emp.days[String(day)]) != null ? String(emp.days[String(day)]).trim() : '';
        const dayDetail = (emp.dayDetails && (emp.dayDetails[String(day)] || emp.dayDetails[day])) || null;
        const isLocked = isPostExit;

        let displayStatus = '';
        let isCellBlank = false;
        if (isPreDoj) {
          displayStatus = '';
          isCellBlank = true;
        } else if (isPostExit) {
          displayStatus = 'LEFT';
          isCellBlank = false;
        } else if (isFuture) {
          displayStatus = '';
          isCellBlank = true;
        } else if (!rawPunch) {
          displayStatus = '';
          isCellBlank = true;
        } else if (/^(WO|SWO|HWO|LA)\b/i.test(rawPunch)) {
          displayStatus = rawPunch.toUpperCase();
          isCellBlank = false;
        } else {
          const isExactP = rawPunch.toUpperCase() === 'P';
          if (hidePStatus && isExactP) {
            displayStatus = '';
            isCellBlank = true;
          } else {
            displayStatus = rawPunch;
            isCellBlank = false;
          }
        }

        const hasNote = Boolean(dayDetail && dayDetail.note && String(dayDetail.note).trim());
        const cellTitle = formatCellHoverTitle({ emp, day, isPreDoj, isPostExit, isFuture, isCellBlank, rawPunch, displayStatus, dayDetail, isLocked });

        return (
          <MusterDayCell
            key={day}
            emp={emp}
            day={day}
            displayStatus={displayStatus}
            isCellBlank={isCellBlank}
            isToday={isToday}
            isHighlightedToday={Boolean(isHighlighted && isToday)}
            isFuture={isFuture}
            isPreDoj={isPreDoj}
            isPostExit={isPostExit}
            isLocked={isLocked}
            canInlineEdit={canInlineEdit}
            hasNote={hasNote}
            cellTitle={cellTitle}
            layout={layout}
            onSelect={onSelectCell}
          />
        );
      })}

      <td
        onClick={() => onOpenSummaryDrilldown && onOpenSummaryDrilldown(emp, 'penalty')}
        title={`Click to view days • Late (LT): ${emp.late || 0} • Early (EG): ${emp.early || 0} • Missing (MP): ${emp.missing || 0} (Total: ${emp.penaltyCount ?? emp.late ?? 0} → Late Ded.: ${emp.latCut || 0})`}
        className="px-1.5 py-0.5 text-center font-mono font-bold text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50/40 dark:bg-amber-950/20 border-l-2 border-slate-200/90 dark:border-white/10 cursor-pointer hover:bg-amber-100/70 hover:underline transition"
      >
        {emp.penaltyCount ?? emp.late ?? 0}
      </td>
      <td
        onClick={() => onOpenSummaryDrilldown && onOpenSummaryDrilldown(emp, 'latCut')}
        title="Click to view Late Deduction breakdown"
        className="px-1.5 py-0.5 text-center font-mono font-bold text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50/40 dark:bg-rose-950/20 border-r border-slate-200/90 dark:border-white/10 cursor-pointer hover:bg-rose-100/70 hover:underline transition"
      >
        {emp.latCut || 0}
      </td>
      <td
        onClick={() => onOpenSummaryDrilldown && onOpenSummaryDrilldown(emp, 'la')}
        title="Click to view Leave Adjustment (LA) details"
        className="px-1 py-0.5 text-center font-mono font-bold text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-50/25 dark:bg-emerald-950/15 border-r border-slate-200/60 dark:border-white/5 cursor-pointer hover:bg-emerald-100/70 hover:underline transition"
      >
        {emp.la || 0}
      </td>
      <td
        onClick={() => onOpenSummaryDrilldown && onOpenSummaryDrilldown(emp, 'seBonus')}
        title={`Click to view WO & SE days • ${emp.woCap ?? 4} allowed WO − ${emp.wo || 0} used WO = ${emp.sundayExtra || 0}`}
        className="px-1 py-0.5 text-center font-mono font-bold text-[11px] text-indigo-700 dark:text-indigo-300 bg-indigo-50/35 dark:bg-indigo-950/20 border-r border-slate-200/60 dark:border-white/5 cursor-pointer hover:bg-indigo-100/70 hover:underline transition"
      >
        {emp.sundayExtra || 0}
      </td>
      <td
        onClick={() => onOpenSummaryDrilldown && onOpenSummaryDrilldown(emp, 'halfDays')}
        title="Click to view Half Days (HD / HDL / HWO)"
        className="px-1.5 py-0.5 text-center font-mono text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer hover:bg-slate-200/60 hover:underline transition"
      >
        {emp.se || 0}
      </td>
      <td
        onClick={() => onOpenSummaryDrilldown && onOpenSummaryDrilldown(emp, 'absent')}
        title="Click to view Absent (A / LOP) dates"
        className="px-1.5 py-0.5 text-center font-mono font-bold text-[11px] text-rose-700 dark:text-rose-300 cursor-pointer hover:bg-rose-100/60 hover:underline transition"
      >
        {emp.ab || 0}
      </td>
      <td
        onClick={() => onOpenSummaryDrilldown && onOpenSummaryDrilldown(emp, 'ot')}
        title="Click to view Overtime dates"
        className="px-1.5 py-0.5 text-center font-mono text-[11px] text-sky-700 dark:text-sky-300 cursor-pointer hover:bg-sky-100/60 hover:underline transition"
      >
        {emp.ot || 0}
      </td>
      <td
        onClick={() => onOpenSummaryDrilldown && onOpenSummaryDrilldown(emp, 'netDays')}
        title={`Click to view full breakdown • Present+MP+Leave: ${emp.tpd || 0} • WO: ${emp.wo || 0} • SE: ${emp.sundayExtra || 0} • LA: ${emp.la || 0} • HD: ${emp.se || 0} (×0.5) • Late Ded.: -${emp.latCut || 0}`}
        className="px-2 py-0.5 text-center font-mono font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/20 text-[11.5px] cursor-pointer hover:bg-emerald-100/80 hover:underline transition"
      >
        {emp.tot || emp.tpd || 0}
      </td>
    </tr>
  );
}, (prev, next) => (
  prev.emp === next.emp &&
  prev.empIdx === next.empIdx &&
  prev.isHighlighted === next.isHighlighted &&
  prev.isFlat === next.isFlat &&
  prev.dayMetaList === next.dayMetaList &&
  prev.hidePStatus === next.hidePStatus &&
  prev.canInlineEdit === next.canInlineEdit &&
  prev.isMobileView === next.isMobileView &&
  prev.layout === next.layout &&
  prev.onSelectCell === next.onSelectCell &&
  prev.onOpenSummaryDrilldown === next.onOpenSummaryDrilldown &&
  prev.formatCellHoverTitle === next.formatCellHoverTitle
));

export default function MusterMatrixPage() {
  const {
    activeDepartments,
    definedDepartments,
    orgBranches,
    selectedMonthIdx,
    selectedYear,
    currentActiveDay,
    currentOrgKey,
    currentOrgConfig,
    shifts,
    regularizations,
    updateCellPunch,
    updateCellNote,
    toggleDepartment,
    switchMonth,
    openEmployeeFromPortal
  } = useOrgStore();

  const { openModal, toast } = useModal();
  const { currentUser, hasRbacPermission, provisionedUsers } = useAuth();
  const { rules } = useRules();
  const { readabilityMode } = usePreferences();

  const nonEmployeeKeys = useMemo(() => {
    const keys = new Set();
    const phones = new Set();
    (provisionedUsers || []).forEach(u => {
      const r = String(u.role || u.role_key || '').trim().toLowerCase();
      if (r && r !== 'employee' && r !== 'staff') {
        if (u.empKey) keys.add(String(u.empKey));
        if (u.emp_key) keys.add(String(u.emp_key));
        if (u.punch) keys.add(`punc_${u.punch}`);
        if (u.phone) phones.add(String(u.phone).trim());
      }
    });
    return { keys, phones };
  }, [provisionedUsers]);

  const isEmployeeOnly = useCallback((emp) => {
    if (!emp) return false;
    const r = String(emp.role || emp.role_key || '').trim().toLowerCase();
    if (r && r !== 'employee' && r !== 'staff') return false;
    const k1 = String(emp.empKey || emp.emp_key || '');
    const k2 = emp.punc ? `punc_${emp.punc}` : '';
    const ph = String(emp.phone || '').trim();
    if ((k1 && nonEmployeeKeys.keys.has(k1)) || (k2 && nonEmployeeKeys.keys.has(k2)) || (ph && nonEmployeeKeys.phones.has(ph))) {
      return false;
    }
    return true;
  }, [nonEmployeeKeys]);

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO'].includes(userRole);
  const canInlineEdit = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'monthMatrix_inlineEdit') : false);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState('ALL');
  const [selectedBranchFilter, setSelectedBranchFilter] = useState('ALL');
  const [hidePStatus, setHidePStatus] = useState(true);
  const [exceptionsOnly, setExceptionsOnly] = useState(false);
  const [editingCell, setEditingCell] = useState(null); // { empKey, day, empName, dayDetail, currentVal }
  const [customLateMins, setCustomLateMins] = useState('');
  const [customEarlyMins, setCustomEarlyMins] = useState('');
  const [cellNoteDraft, setCellNoteDraft] = useState('');
  const [summaryDrilldown, setSummaryDrilldown] = useState(null); // { emp, metric }
  const [minuteMode, setMinuteMode] = useState('LT'); // 'LT' | 'EG'
  const [isLateMode, setIsLateMode] = useState(false);
  const [highlightedEmpId, setHighlightedEmpId] = useState(null);
  const [kpiDropdownOpen, setKpiDropdownOpen] = useState(false);
  const kpiDropdownRef = useRef(null);
  const [isMobileView, setIsMobileView] = useState(() =>
    (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches)
  );
  const layout = useMemo(
    () => getMusterLayout(readabilityMode, isMobileView),
    [readabilityMode, isMobileView]
  );

  React.useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e) => setIsMobileView(e.matches);
    setIsMobileView(mq.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  React.useEffect(() => {
    if (!kpiDropdownOpen) return undefined;
    const handleOutside = (e) => {
      if (kpiDropdownRef.current && !kpiDropdownRef.current.contains(e.target)) {
        setKpiDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [kpiDropdownOpen]);

  // Compute live pending governance requests count from PostgreSQL regularizations
  const pendingRequestsCount = useMemo(() => {
    return (Array.isArray(regularizations) ? regularizations : [])
      .filter(r => String(r.status || '').toLowerCase() === 'pending')
      .length;
  }, [regularizations]);

  const tableContainerRef = useRef(null);

  // Listen for Find Employee -> Jump to Employee / Today events
  React.useEffect(() => {
    const handleJump = (e) => {
      const { empKey, punc, jumpToToday } = e.detail || {};
      const targetId = String(punc || empKey || '').trim();
      if (!targetId) return;

      // Ensure department containing employee is expanded & filters don't hide them
      const ownerDept = activeDepartments.find((d) =>
        (d.employees || []).some(
          (emp) => String(emp.punc || '') === targetId || String(emp.empKey || emp.id || '') === targetId
        )
      );
      if (ownerDept && ownerDept.collapsed) {
        toggleDepartment(ownerDept.id);
      }
      if (selectedDeptFilter !== 'ALL' && ownerDept && selectedDeptFilter !== ownerDept.id && selectedDeptFilter !== ownerDept.name) {
        setSelectedDeptFilter('ALL');
      }
      if (selectedBranchFilter !== 'ALL') {
        setSelectedBranchFilter('ALL');
      }
      if (exceptionsOnly) {
        setExceptionsOnly(false);
      }
      if (searchTerm) {
        setSearchTerm('');
      }

      setHighlightedEmpId(targetId);
      setTimeout(() => {
        const container = tableContainerRef.current;
        const rowEl = document.querySelector(`[data-emp-row="${CSS.escape(targetId)}"]`);
        const todayTh = document.getElementById('muster-today-col-header');

        if (container) {
          const stickyLeftOffset = layout.stickyLeftWidth + (isMobileView ? 18 : 38);
          const targetTop = rowEl
            ? Math.max(0, rowEl.offsetTop - Math.round(container.clientHeight / 2) + 20)
            : container.scrollTop;
          const targetLeft = (jumpToToday && todayTh)
            ? Math.max(0, todayTh.offsetLeft - stickyLeftOffset - Math.round((container.clientWidth - stickyLeftOffset) / 2) + Math.round(layout.dayWidth))
            : container.scrollLeft;

          container.scrollTo({ top: targetTop, left: targetLeft, behavior: 'smooth' });
        } else if (rowEl && typeof rowEl.scrollIntoView === 'function') {
          rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 90);

      setTimeout(() => {
        setHighlightedEmpId((prev) => (prev === targetId ? null : prev));
      }, 2800);
    };

    window.addEventListener('yash:jump-to-employee', handleJump);
    return () => window.removeEventListener('yash:jump-to-employee', handleJump);
  }, [activeDepartments, toggleDepartment, selectedDeptFilter, exceptionsOnly, searchTerm, isMobileView, layout]);

  const istToday = useMemo(() => getIstCurrentDate(), []);

  const yearToUse = Number(selectedYear || istToday.year || CURRENT_YEAR);
  const isLeap = (yearToUse % 4 === 0 && (yearToUse % 100 !== 0 || yearToUse % 400 === 0));
  const monthObj = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', days: 30 };
  const totalDays = (selectedMonthIdx === 1) ? (isLeap ? 29 : 28) : (monthObj.days || 31);
  const curMonth = { ...monthObj, year: yearToUse, days: totalDays };

  const { daysOfWeek, sundays } = useMemo(
    () => getCalendarDaysInfo(selectedMonthIdx, yearToUse),
    [selectedMonthIdx, yearToUse]
  );

  // Compute live telemetry stats across roster
  const stats = useMemo(() => {
    let total = 0;
    let present = 0;
    let late = 0;
    let absent = 0;
    let missing = 0;
    let early = 0;
    let newly = 0;
    let ot = 0;
    let terminated = 0;
    let exceptionStaffCount = 0;

    activeDepartments.forEach(dept => {
      (dept.employees || []).forEach(emp => {
        if (isEmployeeHiddenInMonth(emp, yearToUse, selectedMonthIdx)) return;
        const postExitToday = isPostExitDate(emp, yearToUse, selectedMonthIdx, currentActiveDay);
        if (isEmployeeInactive(emp)) terminated++;
        if (postExitToday) return;

        total++;
        if (isEmployeeNewJoiner(emp, selectedMonthIdx, rules)) newly++;
        if (emp.ot && emp.ot > 0) ot++;

        // Day specific status
        const dCode = (emp.days && emp.days[String(currentActiveDay)]) || '';
        const c = dCode.toUpperCase().trim();
        if (c === 'P' || c.startsWith('LT') || c.startsWith('EG') || c === 'NJ' || c === 'FLEX') present++;
        if (c.startsWith('LT')) late++;
        if (c === 'A' || c === 'LOP') absent++;
        if (c === 'MP') missing++;
        if (c.startsWith('EG')) early++;

        const isDayException = c.startsWith('LT') || c === 'A' || c === 'LOP' || c === 'MP' || c.startsWith('EG') || c === 'HD';
        if (isDayException) exceptionStaffCount++;
      });
    });

    return { total, present, late, absent, missing, early, newly, ot, terminated, exceptionStaffCount };
  }, [activeDepartments, currentActiveDay, selectedMonthIdx, yearToUse, rules]);

  const openKpiDrilldown = useCallback((statusKey, label) => {
    const allEmps = activeDepartments
      .flatMap(dept => (dept.employees || []))
      .filter(emp => !isEmployeeHiddenInMonth(emp, yearToUse, selectedMonthIdx));
    const dayStr = String(currentActiveDay);
    const matchesCode = (emp, dStr, key) => {
      if (key === 'TERMINATED') return isEmployeeInactive(emp);
      if (isPostExitDate(emp, yearToUse, selectedMonthIdx, Number(dStr))) return false;
      const c = String((emp.days && emp.days[dStr]) || '').toUpperCase().trim();
      switch (key) {
        case 'ALL': return true;
        case 'PRESENT': return c === 'P' || c.startsWith('LT') || c.startsWith('EG') || c === 'NJ' || c === 'FLEX';
        case 'LATE': return c.startsWith('LT');
        case 'ABSENT': return c === 'A' || c === 'LOP';
        case 'MISSING': return c === 'MP';
        case 'EARLY': return c.startsWith('EG');
        case 'NEWLY': return isEmployeeNewJoiner(emp, selectedMonthIdx, rules);
        case 'OT': return Boolean(emp.ot && emp.ot > 0);
        default: return true;
      }
    };

    const dayEmployees = allEmps.filter(emp => matchesCode(emp, dayStr, statusKey));
    const maxD = Math.min(Number(currentActiveDay || totalDays), totalDays);
    const mtdEmployees = statusKey === 'ALL' || statusKey === 'NEWLY' || statusKey === 'OT' || statusKey === 'TERMINATED'
      ? dayEmployees
      : allEmps.filter(emp => {
        for (let d = 1; d <= maxD; d++) {
          if (matchesCode(emp, String(d), statusKey)) return true;
        }
        return false;
      });

    openModal('drilldownModal', {
      title: `Department Muster - ${label}`,
      categoryKey: statusKey,
      categoryLabel: label,
      branchName: selectedDeptFilter === 'ALL' ? 'All Departments' : selectedDeptFilter,
      orgName: 'Yash Honda',
      dayNum: currentActiveDay,
      dayNum: Number(currentActiveDay || 1),
      employees: dayEmployees,
      mtdEmployees
    });
  }, [activeDepartments, currentActiveDay, totalDays, selectedDeptFilter, selectedMonthIdx, rules, openModal]);

  const branchOptions = useMemo(() => {
    return (orgBranches || []).map(b => String(b || '').trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [orgBranches]);

  const definedDeptOptions = useMemo(() => {
    return (definedDepartments || []).map(d => (typeof d === 'string' ? d : d?.name)).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [definedDepartments]);

  // Filter departments based on search, dept dropdown, branch dropdown, and exceptions-only
  const filteredDepartments = useMemo(() => {
    return activeDepartments.map(dept => {
      if (selectedDeptFilter !== 'ALL' && dept.id !== selectedDeptFilter && dept.name !== selectedDeptFilter) {
        return null;
      }
      const employees = (dept.employees || []).filter(e => {
        if (isEmployeeHiddenInMonth(e, yearToUse, selectedMonthIdx)) return false;
        if (selectedBranchFilter !== 'ALL') {
          const empBranch = String(e.loc || e.location || 'HQ').trim();
          if (empBranch !== selectedBranchFilter) return false;
        }
        if (exceptionsOnly) {
          const dCode = (e.days && e.days[String(currentActiveDay)]) || '';
          const c = dCode.toUpperCase().trim();
          const hasEx = c.startsWith('LT') || c === 'A' || c === 'LOP' || c === 'MP' || c.startsWith('EG') || c === 'HD';
          if (!hasEx) return false;
        }
        if (!searchTerm) return true;
        const term = searchTerm.toLowerCase();
        return (
          (e.name && e.name.toLowerCase().includes(term)) ||
          (e.punc && String(e.punc).includes(term)) ||
          (e.desig && e.desig.toLowerCase().includes(term)) ||
          (e.loc && e.loc.toLowerCase().includes(term))
        );
      });
      if ((exceptionsOnly || searchTerm || selectedBranchFilter !== 'ALL' || (dept.employees || []).length !== employees.length) && employees.length === 0) {
        return null;
      }
      return { ...dept, employees };
    }).filter(Boolean);
  }, [activeDepartments, searchTerm, selectedDeptFilter, selectedBranchFilter, exceptionsOnly, currentActiveDay, isEmployeeOnly, yearToUse, selectedMonthIdx]);

  const totalFilteredEmployees = useMemo(
    () => filteredDepartments.reduce((sum, d) => sum + (d.employees || []).length, 0),
    [filteredDepartments]
  );

  const dayMetaList = useMemo(() => (
    Array.from({ length: totalDays }, (_, i) => {
      const day = i + 1;
      return {
        day,
        isToday: day === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year,
        isFuture: isFutureDate(yearToUse, selectedMonthIdx, day)
      };
    })
  ), [totalDays, istToday.day, istToday.monthIdx, istToday.year, selectedMonthIdx, yearToUse]);

  const handleOpenSummaryDrilldown = useCallback((emp, metric) => {
    setSummaryDrilldown({ emp, metric });
  }, []);

  const summaryDrilldownData = useMemo(() => {
    if (!summaryDrilldown?.emp) return null;
    const { emp, metric } = summaryDrilldown;
    const rows = [];
    const daysMap = emp.days || {};
    const detailsMap = emp.dayDetails || {};

    for (let d = 1; d <= totalDays; d++) {
      if (isPreJoiningDate(emp.doj, yearToUse, selectedMonthIdx, d)) continue;
      if (isPostExitDate(emp, yearToUse, selectedMonthIdx, d)) continue;
      if (isFutureDate(yearToUse, selectedMonthIdx, d)) continue;

      const dStr = String(d);
      const rawCode = String(daysMap[dStr] || '').trim();
      const upper = rawCode.toUpperCase();
      const det = detailsMap[dStr] || detailsMap[d] || {};
      const dow = daysOfWeek[(d - 1) % 7] || '';
      const inOut = `${det.inTime || '--'} / ${det.outTime || '--'}`;
      const lateMin = Number(det.lateMin || 0) || ((upper.match(/LT[^\d]*(\d+)/) || [])[1] ? parseInt((upper.match(/LT[^\d]*(\d+)/) || [])[1], 10) : 0);
      const earlyMin = Number(det.earlyMin || 0) || ((upper.match(/EG[^\d]*(\d+)/) || [])[1] ? parseInt((upper.match(/EG[^\d]*(\d+)/) || [])[1], 10) : 0);
      const otMin = Number(det.otMin || 0);
      const isMp = /MP|MISS/i.test(upper);
      const isWo = /^(WO|SWO|SUN|OFF)\b/.test(upper);
      const isHwo = /^HWO\b/.test(upper);
      const isLa = /^LA\b/.test(upper);
      const isHd = /(?:^|[\/\s])(SE\b|SHORT|HD\b|HDL\b)/i.test(upper) || isHwo;
      const isAb = /(?:^|[\/\s])(A\b|^\d{1,2}A\b|^DA\b|LOP)/i.test(upper) && !isLa && !isHwo;

      let include = false;
      let detailText = det.note ? `Note: ${det.note}` : (det.duration || '');
      let contribution = '';

      if (metric === 'penalty' || metric === 'latCut') {
        const parts = [];
        if (lateMin > 0) parts.push(`LT ${lateMin}m (+1)`);
        if (earlyMin > 0) parts.push(`EG ${earlyMin}m (+1)`);
        if (isMp) parts.push('MP (+1)');
        if (parts.length > 0) {
          include = true;
          detailText = parts.join(' • ');
          contribution = `+${parts.length}`;
        }
      } else if (metric === 'la') {
        if (isLa) {
          include = true;
          detailText = 'Auto-adjusted extra Absent (+1 paid)';
          contribution = '+1';
        }
      } else if (metric === 'seBonus') {
        if (isWo || isHwo) {
          include = true;
          detailText = isHwo ? 'Half Weekly Off (0.5 WO)' : 'Weekly Off (1 WO)';
          contribution = isHwo ? '0.5 WO' : '1 WO';
        }
      } else if (metric === 'halfDays') {
        if (isHd) {
          include = true;
          detailText = isHwo ? 'Half WO + 0.5 worked' : 'Half Day (0.5 paid)';
          contribution = '+0.5';
        }
      } else if (metric === 'absent') {
        if (isAb) {
          include = true;
          detailText = det.note ? `Note: ${det.note}` : 'Unpaid Absent';
          contribution = '0';
        }
      } else if (metric === 'ot') {
        if (otMin > 0) {
          include = true;
          const hrs = Math.round((otMin / 60) * 10) / 10;
          detailText = `${otMin} mins (${hrs} hrs)`;
          contribution = `${hrs}h`;
        }
      } else if (metric === 'netDays') {
        if (upper) {
          include = true;
          if (isLa) contribution = '+1 (LA)';
          else if (isHwo) contribution = '+0.5 WO / +0.5';
          else if (isWo) contribution = '+1 (WO)';
          else if (isHd) contribution = '+0.5';
          else if (isAb) contribution = '0';
          else if (/^H\b/.test(upper)) contribution = '0 (Holiday)';
          else if (isMp) contribution = '+1 (MP)';
          else contribution = '+1';
        }
      }

      if (include) {
        rows.push({
          day: d,
          dow: dow.slice(0, 3),
          code: rawCode || '-',
          inOut,
          detailText,
          contribution,
          hasNote: Boolean(det.note && String(det.note).trim())
        });
      }
    }

    const metaMap = {
      penalty: {
        title: 'LT/EG/MP Breakdown',
        value: emp.penaltyCount ?? emp.late ?? 0,
        accent: '#B45309',
        bg: '#FFFBEB',
        summary: `Late (LT): ${emp.late || 0} • Early (EG): ${emp.early || 0} • Missing (MP): ${emp.missing || 0} → Total: ${emp.penaltyCount ?? emp.late ?? 0}`
      },
      latCut: {
        title: 'Late Deduction Breakdown',
        value: emp.latCut || 0,
        accent: '#BE123C',
        bg: '#FFF1F2',
        summary: `Total penalties: ${emp.penaltyCount ?? emp.late ?? 0} → Deduction applied: −${emp.latCut || 0} day(s)`
      },
      la: {
        title: 'Leave Adjustment (LA)',
        value: emp.la || 0,
        accent: '#047857',
        bg: '#ECFDF5',
        summary: `DOJ: ${emp.doj || 'N/A'} • Used WO: ${emp.wo || 0} / ${emp.woCap ?? 4} • LA unlocked: ${emp.la || 0} (max 1 after 3mo + roundup)`
      },
      seBonus: {
        title: 'Sunday Extra (SE) & Used WOs',
        value: emp.sundayExtra || 0,
        accent: '#4338CA',
        bg: '#EEF2FF',
        summary: `Allowed WO: ${emp.woCap ?? 4} − Used WO: ${emp.wo || 0} = ${emp.sundayExtra || 0} SE bonus day(s)`
      },
      halfDays: {
        title: 'Half Days (HD / HDL / HWO)',
        value: emp.se || 0,
        accent: '#475569',
        bg: '#F8FAFC',
        summary: `Total half days: ${emp.se || 0} (contributes +${(emp.se || 0) * 0.5} to NET DAYS)`
      },
      absent: {
        title: 'Absent Days (A / LOP)',
        value: emp.ab || 0,
        accent: '#BE123C',
        bg: '#FFF1F2',
        summary: `Remaining unpaid Absent days: ${emp.ab || 0}`
      },
      ot: {
        title: 'Overtime Hours (OT)',
        value: emp.ot || 0,
        accent: '#0369A1',
        bg: '#F0F9FF',
        summary: `Total overtime: ${emp.ot || 0} hr(s)`
      },
      netDays: {
        title: 'Net Days Full Breakdown',
        value: emp.tot || emp.tpd || 0,
        accent: '#047857',
        bg: '#ECFDF5',
        summary: `Present+MP+Leave (${emp.tpd || 0}) + WO (${emp.wo || 0}) + SE (${emp.sundayExtra || 0}) + LA (${emp.la || 0}) + HD×0.5 (${(emp.se || 0) * 0.5}) − Late Ded. (${emp.latCut || 0}) = ${emp.tot || emp.tpd || 0}`
      }
    };

    return { emp, metric, meta: metaMap[metric] || metaMap.netDays, rows };
  }, [summaryDrilldown, totalDays, yearToUse, selectedMonthIdx, daysOfWeek]);

  const handleCellClick = useCallback((emp, dayNum) => {
    if (isPostExitDate(emp, yearToUse, selectedMonthIdx, dayNum)) {
      toast(`${emp.name} is inactive (Left ${normalizeLeftDateIso(emp) ? formatMasterDate(normalizeLeftDateIso(emp)) : 'record'}). Switch Active = Yes in Master card to reinstate.`, 'info');
      return;
    }
    if (isFutureDate(yearToUse, selectedMonthIdx, dayNum)) {
      toast('Cannot edit attendance for future dates.', 'info');
      return;
    }

    if (!canInlineEdit) {
      toast('Read-Only: Your role does not have permission for direct muster editing.', 'info');
      return;
    }

    const empKey = getEmployeeKey(emp);
    const rawVal = (emp.days && emp.days[String(dayNum)]) != null ? String(emp.days[String(dayNum)]).trim() : '';
    const currentVal = rawVal || 'P';
    const dayDetail = (emp.dayDetails && (emp.dayDetails[String(dayNum)] || emp.dayDetails[dayNum])) || null;

    // Detect if existing punch is late or early goer minutes like LT-15, EG-20
    let existingLate = '';
    const lateMatch = currentVal.match(/LT[-:\s]?(\d+)/i);
    if (lateMatch) {
      existingLate = lateMatch[1];
    }
    let existingEarly = '';
    const earlyMatch = currentVal.match(/EG[-:\s]?(\d+)/i);
    if (earlyMatch) {
      existingEarly = earlyMatch[1];
    }

    const shiftTimings = extractEmpShiftTimings(
      emp,
      dayDetail,
      (Array.isArray(shifts) && shifts.length > 0) ? shifts : (currentOrgConfig?.shifts || [])
    );

    const initialMode = /^EG\b/i.test(currentVal) ? 'EG' : 'LT';
    setEditingCell({ empKey, emp, day: dayNum, empName: emp.name, dayDetail, currentVal, rawVal, shiftTimings });
    setMinuteMode(initialMode);
    setIsLateMode(initialMode === 'LT' && /^LT\b/i.test(currentVal));
    setCustomLateMins(existingLate || '');
    setCustomEarlyMins(existingEarly || '');
    setCellNoteDraft(dayDetail?.note ? String(dayDetail.note) : '');
  }, [yearToUse, selectedMonthIdx, canInlineEdit, isCellLockedForEdit, curMonth.year, toast, shifts, currentOrgConfig]);

  const handleSaveNote = () => {
    if (!editingCell) return;
    const clean = String(cellNoteDraft || '').trim();
    const author = currentUser?.name || currentUser?.role || 'Admin';
    updateCellNote(editingCell.empKey, editingCell.day, clean, author);
    toast(clean ? `Saved note for ${editingCell.empName} (Day ${editingCell.day})` : `Removed note for Day ${editingCell.day}`, clean ? 'success' : 'info');
    setEditingCell(null);
  };

  const handleClearNote = () => {
    if (!editingCell) return;
    const author = currentUser?.name || currentUser?.role || 'Admin';
    updateCellNote(editingCell.empKey, editingCell.day, '', author);
    setCellNoteDraft('');
    toast(`Removed note for ${editingCell.empName} (Day ${editingCell.day})`, 'info');
    setEditingCell(null);
  };

  const applyStatusCode = (code) => {
    if (!editingCell) return;
    const prevUpper = String(editingCell.rawVal || '').trim().toUpperCase();
    const nextUpper = String(code || '').trim().toUpperCase();
    const isPrevWo = prevUpper === 'WO' || prevUpper === 'SWO' || (!prevUpper && sundays.includes(editingCell.day));
    const isNextWorked = /^(P|HD|SE|LT|EG|MP|NJ|FLEX)\b/i.test(nextUpper);

    updateCellPunch(editingCell.empKey, editingCell.day, code);

    // If an employee was on WO and Admin marks them Present / HD / LT / EG / MP, push WO to the next Absent date
    // while strictly enforcing the monthly WO cap from Attendance Rules (absentToWoCount) when Auto-WO is enabled.
    if (isPrevWo && isNextWorked) {
      const empDays = editingCell.emp?.days || {};
      const maxWoLimit = rules?.enableAbsentToWo
        ? resolveMonthlyWoCap(rules, yearToUse, selectedMonthIdx)
        : null;
      let otherWoCount = 0;
      for (let d = 1; d <= totalDays; d++) {
        if (d === editingCell.day) continue;
        const val = String(empDays[String(d)] || '').trim().toUpperCase();
        if (/^(WO|SWO|SUN|OFF)\b/.test(val)) otherWoCount++;
      }

      if (maxWoLimit !== null && otherWoCount >= maxWoLimit) {
        toast(`Updated Day ${editingCell.day} to "${code}" (WO cap of ${maxWoLimit} already reached — no extra WO added)`, 'info');
      } else {
        let nextAbsentDay = null;
        for (let d = editingCell.day + 1; d <= totalDays; d++) {
          const val = String(empDays[String(d)] || '').trim().toUpperCase();
          if (val === 'A' || val === 'LOP' || val === 'ABSENT') {
            nextAbsentDay = d;
            break;
          }
        }
        if (nextAbsentDay !== null) {
          updateCellPunch(editingCell.empKey, nextAbsentDay, 'WO');
          toast(`Day ${editingCell.day} → "${code}" • WO pushed to Day ${nextAbsentDay} for ${editingCell.empName}`, 'success');
        } else {
          toast(`Updated Day ${editingCell.day} to "${code}" (no upcoming Absent day to push WO)`, 'info');
        }
      }
    } else {
      toast(`Updated Day ${editingCell.day} to "${code}" for ${editingCell.empName}`, 'success');
    }
    setEditingCell(null);
  };

  const handleSetLate = (minsToUse, modeOverride) => {
    if (!editingCell) return;
    const activeMode = modeOverride || minuteMode || 'LT';
    const rawMins = minsToUse !== undefined
      ? minsToUse
      : ((activeMode === 'EG' ? customEarlyMins : customLateMins) || '15');
    const cleanMins = String(rawMins).replace(/[^0-9]/g, '');
    const finalCode = cleanMins ? `${activeMode}-${cleanMins}` : activeMode;
    applyStatusCode(finalCode);
  };

  const handleClearStatus = () => {
    if (!editingCell) return;
    updateCellPunch(editingCell.empKey, editingCell.day, '');
    toast(`Cleared attendance status for Day ${editingCell.day}`, 'info');
    setEditingCell(null);
  };

  const jumpToToday = () => {
    if (selectedMonthIdx !== istToday.monthIdx || (selectedYear && Number(selectedYear) !== istToday.year)) {
      switchMonth(istToday.monthIdx, istToday.year);
    }
    if (tableContainerRef.current) {
      const colWidth = layout.dayWidth;
      const scrollPos = Math.max(0, (istToday.day - 2) * colWidth);
      tableContainerRef.current.scrollTo({ left: scrollPos, behavior: 'smooth' });
      toast(`Jumped to Day ${istToday.day} (${(MONTHS[istToday.monthIdx] && MONTHS[istToday.monthIdx].short) || 'Nov'})`, 'info');
    }
  };

  const toggleAllDepts = (expand) => {
    activeDepartments.forEach(d => {
      if (d.collapsed === expand) {
        toggleDepartment(d.id);
      }
    });
    toast(expand ? 'Expanded all departments' : 'Collapsed all departments', 'info');
  };

  const formatCellHoverTitle = useCallback(({ emp, day, isPreDoj, isPostExit, isFuture, isCellBlank, rawPunch, displayStatus, dayDetail, isLocked }) => {
    if (isPreDoj) {
      return `${emp.name} • Day ${day} (${day} ${curMonth.short} ${yearToUse}) (Pre-Joining Date — Joined ${emp.doj})`;
    }
    if (isPostExit) {
      return `${emp.name} • Day ${day} (${day} ${curMonth.short} ${yearToUse}) (Inactive / Left${normalizeLeftDateIso(emp) ? ` — Left ${formatMasterDate(normalizeLeftDateIso(emp))}` : ''})`;
    }
    if (isFuture) {
      return `${emp.name} • Day ${day} (${day} ${curMonth.short} ${yearToUse}): Future Date`;
    }
    const statusText = isCellBlank
      ? (hidePStatus && rawPunch.toUpperCase() === 'P' ? 'Present (P hidden)' : 'No attendance marked')
      : displayStatus;
    let title = `${emp.name} • Day ${day} (${day} ${curMonth.short} ${yearToUse}) • Status: ${statusText}`;
    if (dayDetail?.autoAbsentShiftMissed) {
      title += ` (Auto-Absent: No punch within ${dayDetail.cutoffMinutes || 60}m of shift${dayDetail.shiftStart ? ` ${dayDetail.shiftStart}` : ''})`;
    }
    if (dayDetail && (dayDetail.inTime || dayDetail.outTime || dayDetail.duration || dayDetail.totDuration)) {
      const inVal = dayDetail.inTime || '--';
      const outVal = dayDetail.outTime || '--';
      const durVal = dayDetail.duration || dayDetail.totDuration || '';
      title += ` | In: ${inVal} | Out: ${outVal}`;
      if (durVal) title += ` | Duration: ${durVal}`;
      if (dayDetail.shiftInfo?.name) title += ` | Shift: ${dayDetail.shiftInfo.name}`;
    }
    if (dayDetail?.note && String(dayDetail.note).trim()) {
      title += `\nNote: ${String(dayDetail.note).trim()}${dayDetail.noteBy ? ` (— ${dayDetail.noteBy})` : ''}`;
    }
    if (!canInlineEdit) title += ' (Read-only)';
    else title += isCellBlank ? ' (Click to mark)' : ' (Click to edit)';
    return title;
  }, [curMonth.short, yearToUse, hidePStatus, canInlineEdit]);

  return (
    <div id="module-operational" className="flex-1 min-h-0 w-full flex flex-col overflow-hidden relative z-10">
      {/* ================= DEDICATED CONTROL & ACTION TOOLBAR ================= */}
      <div className="px-3 md:px-6 py-2 bg-red-50/35 dark:bg-white/[0.02] border-b border-red-200/70 dark:border-white/10 shrink-0 flex flex-wrap items-center justify-between gap-2 text-xs">
        {/* Left: Search & Department Controls */}
        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          {/* Search input */}
          <div className="relative w-full sm:w-72">
            <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-red-400 text-xs pointer-events-none"></i>
            <input
              type="text"
              placeholder="Search staff, punch, role..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-12 py-1.5 bg-white dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-lg text-xs font-medium text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-400 shadow-2xs transition"
              title="Search employees &amp; actions (Ctrl / ⌘ + K)"
            />
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/10 text-[9px] font-mono text-slate-400 font-semibold">
              ⌘K
            </kbd>
          </div>

          {/* Department filter */}
          <div className="relative">
            <select
              id="dept-filter"
              value={selectedDeptFilter}
              onChange={(e) => setSelectedDeptFilter(e.target.value)}
              className="appearance-none bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-white/10 rounded-lg pl-3 pr-8 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-none shadow-2xs transition"
            >
              <option value="ALL">All Departments</option>
              {definedDeptOptions.length === 0 ? (
                <option value="" disabled>There is no defined data</option>
              ) : (
                definedDeptOptions.map(dName => (
                  <option key={dName} value={dName}>{dName}</option>
                ))
              )}
            </select>
            <i className="fa-solid fa-chevron-down absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-[8px] pointer-events-none"></i>
          </div>

          {/* Branch filter */}
          <div className="relative">
            <select
              id="branch-filter"
              value={selectedBranchFilter}
              onChange={(e) => setSelectedBranchFilter(e.target.value)}
              className="appearance-none bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-white/10 rounded-lg pl-3 pr-8 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-none shadow-2xs transition"
            >
              <option value="ALL">All Branches</option>
              {branchOptions.length === 0 ? (
                <option value="" disabled>There is no defined data</option>
              ) : (
                branchOptions.map(b => (
                  <option key={b} value={b}>{b}</option>
                ))
              )}
            </select>
            <i className="fa-solid fa-chevron-down absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-[8px] pointer-events-none"></i>
          </div>

          {/* Show / Hide "P" Status Toggle Button */}
          <button
            id="toggle-hide-p-btn"
            type="button"
            onClick={() => setHidePStatus(prev => !prev)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            title={hidePStatus ? 'Click to show "P" (Present) attendance marks' : 'Click to hide "P" (Present) marks and highlight exceptions'}
          >
            <i className={`fa-solid ${hidePStatus ? 'fa-eye text-red-600 dark:text-red-400' : 'fa-eye-slash text-slate-400'} text-xs`}></i>
            <span>{hidePStatus ? 'Show "P"' : 'Hide "P"'}</span>
          </button>

          {/* KPI Summary Dropdown Icon (Roster, Present, Absent, etc.) */}
          <div className="relative" ref={kpiDropdownRef}>
            <button
              id="btn-muster-kpi-dropdown"
              type="button"
              onClick={() => setKpiDropdownOpen(prev => !prev)}
              aria-expanded={kpiDropdownOpen}
              aria-label="Attendance summary counters"
              title="Attendance summary (Roster, Present, Late, Absent, etc.)"
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs transition cursor-pointer ${kpiDropdownOpen
                  ? 'border-red-400 bg-red-50 text-red-700'
                  : 'border-red-200/90 dark:border-white/10 bg-white dark:bg-slate-800 text-red-600 dark:text-red-300 hover:bg-red-50/70'
                }`}
            >
              <i className="fa-solid fa-chart-pie text-xs" aria-hidden="true"></i>
              <i className={`fa-solid fa-chevron-${kpiDropdownOpen ? 'up' : 'down'} text-[9px]`} aria-hidden="true"></i>
            </button>

            {kpiDropdownOpen && (
              <div
                className="absolute left-0 mt-2 w-60 rounded-xl bg-white dark:bg-slate-900 shadow-xl z-50 p-2 flex flex-col gap-1"
                style={{ border: '1px solid #FECACA' }}
              >
                {[
                  { id: 'kpi-total', key: 'ALL', title: 'Total Roster', label: 'Roster', val: stats.total, dot: '#64748B', text: '#0F172A', bg: '#F8FAFC' },
                  { id: 'kpi-present', key: 'PRESENT', title: 'Present', label: 'Present', val: stats.present, dot: '#10B981', text: '#047857', bg: '#ECFDF5' },
                  { id: 'kpi-late', key: 'LATE', title: 'Lates', label: 'Late', val: stats.late, dot: '#F59E0B', text: '#B45309', bg: '#FFFBEB' },
                  { id: 'kpi-absent', key: 'ABSENT', title: 'Absents', label: 'Absent', val: stats.absent, dot: '#F43F5E', text: '#BE123C', bg: '#FFF1F2' },
                  { id: 'kpi-missing', key: 'MISSING', title: 'Missing Punch', label: 'Missing', val: stats.missing, dot: '#6366F1', text: '#4338CA', bg: '#EEF2FF' },
                  { id: 'kpi-early', key: 'EARLY', title: 'Early Goers', label: 'Early', val: stats.early, dot: '#F97316', text: '#C2410C', bg: '#FFF7ED' },
                  { id: 'kpi-newly', key: 'NEWLY', title: 'Newly Joined', label: 'New', val: stats.newly, dot: '#06B6D4', text: '#0E7490', bg: '#ECFEFF' },
                  { id: 'kpi-ot', key: 'OT', title: 'Overtime', label: 'OT', val: stats.ot, dot: '#0EA5E9', text: '#0369A1', bg: '#F0F9FF' },
                  { id: 'kpi-terminated', key: 'TERMINATED', title: 'Left / Terminated', label: 'Terminated', val: stats.terminated, dot: '#DC2626', text: '#B91C1C', bg: '#FEF2F2' }
                ].map(item => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setKpiDropdownOpen(false);
                      openKpiDrilldown(item.key, item.title);
                    }}
                    className="w-full px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-between transition cursor-pointer hover:opacity-90"
                    style={{ backgroundColor: item.bg, color: item.text }}
                  >
                    <span className="inline-flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.dot }}></span>
                      <span>{item.label}</span>
                    </span>
                    <strong id={item.id} className="font-extrabold font-mono">
                      {item.val}
                    </strong>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Action Buttons & Attendance Rules */}
        <div className="flex items-center gap-2.5 flex-wrap">

          <button
            id="btnFindEmployee"
            type="button"
            onClick={() => openModal('cmdPalette', { mode: 'employee' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 text-xs font-bold border border-slate-200 dark:border-white/10 shadow-2xs transition cursor-pointer"
            title="Quick find employee (Shortcut: / or F)"
          >
            <i className="fa-solid fa-magnifying-glass text-[10px] text-slate-400"></i>
            <span>Find</span>
            <kbd className="px-1 py-0.2 bg-slate-100 dark:bg-black/30 rounded border border-slate-200 dark:border-white/10 text-[8.5px] font-mono text-slate-500">
              / or F
            </kbd>
          </button>

          <button
            id="btnMusterEditLog"
            type="button"
            onClick={() => openModal('musterEditLogModal')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs font-bold border border-red-200 dark:border-red-800/40 shadow-2xs transition cursor-pointer"
            title="View Muster Edit Log"
          >
            <i className="fa-solid fa-clock-rotate-left text-[10px]"></i>
            <span>Edit Log</span>
          </button>

          <button
            id="btnStartTour"
            type="button"
            onClick={() => openModal('interactiveTutorial')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs font-bold border border-red-200/90 dark:border-red-800/40 shadow-2xs transition cursor-pointer"
            title="Interactive guide tour"
          >
            <i className="fa-solid fa-wand-magic-sparkles text-[10px]"></i>
            <span>Tour Guide</span>
          </button>

          {canExportData(userRole) && (
            <button
              id="btnExportDeptMatrix"
              type="button"
              onClick={async () => {
                try {
                  toast('Generating formatted studio Excel report…', 'info');
                  const res = await exportDepartmentMatrixToExcel({
                    activeDepartments,
                    selectedMonthIdx,
                    currentOrgKey,
                    orgLabel: currentOrgConfig?.label || 'Yash Honda'
                  });
                  toast(`Exported Department Muster (${res.count} staff) to Excel`, 'success');
                } catch (err) {
                  console.error(err);
                  toast('Excel export failed: ' + err.message, 'error');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-200/90 dark:border-emerald-800/40 shadow-2xs transition cursor-pointer"
              title="Export Department Sheet Matrix to Excel (.xlsx)"
            >
              <i className="fa-solid fa-file-excel text-emerald-600 text-xs"></i>
              <span>Export Sheet</span>
            </button>
          )}
        </div>
      </div>

      {/* ================= MAIN MUSTER TABLE CONTAINER ================= */}
      <div
        id="containerOpt2"
        ref={tableContainerRef}
        style={{ border: '1px solid #FECACA', boxShadow: '0 4px 16px -6px rgba(185, 28, 28, 0.12)' }}
        className="flex-1 min-h-0 w-full bg-white dark:bg-slate-900 overflow-auto custom-scrollbar relative select-none rounded-2xl"
      >
        {/* Crimson Banner Header matching Day wise page */}
        <div
          className="sticky left-0 z-30 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-1.5"
          style={{
            background: 'linear-gradient(90deg, #991B1B 0%, #DC2626 48%, #B91C1C 100%)',
            borderBottom: '1px solid #991B1B'
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-white">
              {selectedDeptFilter === 'ALL' ? 'MASTER ATTENDANCE MUSTER' : `${selectedDeptFilter} · ATTENDANCE MUSTER`}
            </h2>
            <span
              className="text-[10px] px-2.5 py-0.5 rounded-full font-bold font-mono"
              style={{ backgroundColor: '#FFFFFF', color: '#B91C1C' }}
            >
              {totalFilteredEmployees} STAFF &bull; {curMonth.short.toUpperCase()} {yearToUse}
            </span>
          </div>
        </div>
        <table
          style={{
            tableLayout: 'fixed',
            width: `${layout.fixedColumnsWidth + totalDays * layout.dayWidth}px`
          }}
          className="border-collapse text-left text-xs box-border"
        >
          <colgroup>
            {!isMobileView && <col style={{ width: `${layout.slWidth}px` }} />}
            <col style={{ width: `${layout.idWidth}px` }} />
            <col style={{ width: `${layout.nameWidth}px` }} />
            {!isMobileView && <col style={{ width: `${layout.desigWidth}px` }} />}
            {Array.from({ length: totalDays }, (_, i) => (
              <col key={i + 1} style={layout.colStyle} />
            ))}
            <col style={{ width: `${layout.summary.lates}px` }} />
            <col style={{ width: `${layout.summary.latCut}px` }} />
            <col style={{ width: `${layout.summary.la}px` }} />
            <col style={{ width: `${layout.summary.se}px` }} />
            <col style={{ width: `${layout.summary.halfDays}px` }} />
            <col style={{ width: `${layout.summary.absent}px` }} />
            <col style={{ width: `${layout.summary.otHrs}px` }} />
            <col style={{ width: `${layout.summary.netDays}px` }} />
          </colgroup>
          {/* Table Header */}
          <thead className="sticky top-0 z-30 bg-white dark:bg-slate-800 font-mono text-[11px]" style={{ borderBottom: '2px solid #B91C1C' }}>
            <tr style={layout.headerRowStyle}>
              {!isMobileView && (
                <th style={{ ...layout.slStyle, backgroundColor: '#FFFFFF', color: '#475569', borderBottom: '2px solid #B91C1C' }} className="sticky z-40 dark:bg-slate-800 px-1 py-1.5 text-center border-r border-slate-200 dark:border-white/10 font-extrabold box-border">
                  NO.
                </th>
              )}
              <th style={{ ...layout.idStyle, backgroundColor: '#FFFFFF', color: '#475569', borderBottom: '2px solid #B91C1C' }} className="sticky z-40 dark:bg-slate-800 px-1 py-1.5 text-center border-r border-slate-200 dark:border-white/10 font-extrabold box-border leading-tight">
                ID
              </th>
              <th style={{ ...layout.nameStyle, backgroundColor: '#FFFFFF', color: '#0F172A', borderBottom: '2px solid #B91C1C' }} className={`sticky z-40 dark:bg-slate-800 px-2 py-1.5 text-left ${isMobileView ? 'border-r-2 border-slate-300 shadow-[3px_0_8px_-2px_rgba(15,23,42,0.12)]' : 'border-r border-slate-200 dark:border-white/10'} font-extrabold box-border`}>
                {isMobileView ? 'EMPLOYEE' : 'EMPLOYEE NAME'}
              </th>
              {!isMobileView && (
                <th style={{ ...layout.desigStyle, backgroundColor: '#FFFFFF', color: '#475569', borderBottom: '2px solid #B91C1C' }} className="sticky z-40 dark:bg-slate-800 px-2 py-1.5 text-left border-r-2 border-slate-300 dark:border-white/10 shadow-[4px_0_10px_-2px_rgba(15,23,42,0.08)] font-extrabold box-border">
                  DESIGNATION
                </th>
              )}

              {/* Day Headers 1 to 31 */}
              {Array.from({ length: totalDays }, (_, i) => i + 1).map(day => {
                const dow = daysOfWeek[(day - 1) % 7];
                const isSun = sundays.includes(day);
                const isToday = day === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year;
                const isFuture = isFutureDate(yearToUse, selectedMonthIdx, day);
                const dayLabel = dow ? dow.charAt(0) : '';

                let bg = '#FFFFFF';
                let numColor = '#0F172A';
                let lblColor = '#64748B';
                let bBottom = '2px solid #B91C1C';

                if (isToday) {
                  bg = '#DC2626';
                  numColor = '#FFFFFF';
                  lblColor = '#FFFFFF';
                  bBottom = '2px solid #991B1B';
                } else if (isFuture) {
                  bg = '#F8FAFC';
                  numColor = '#94A3B8';
                  lblColor = '#94A3B8';
                } else if (isSun) {
                  bg = '#FFF5F5';
                  numColor = '#B91C1C';
                  lblColor = '#DC2626';
                }

                return (
                  <th
                    key={day}
                    id={isToday ? 'muster-today-col-header' : undefined}
                    style={{
                      width: `${layout.dayWidth}px`,
                      backgroundColor: bg,
                      color: numColor,
                      borderBottom: bBottom
                    }}
                    className="px-0.5 py-1 text-center border-r border-slate-100 dark:border-white/10 transition-colors select-none box-border"
                  >
                    <div className="flex flex-col items-center justify-center leading-tight gap-0.5">
                      <span
                        className="yh-muster-daynum"
                        style={{
                          fontWeight: 800,
                          color: numColor
                        }}
                      >
                        {day}
                      </span>
                      <span
                        className="yh-muster-daydow uppercase"
                        style={{
                          fontWeight: 700,
                          letterSpacing: '0.04em',
                          color: lblColor
                        }}
                      >
                        {dayLabel}
                      </span>
                    </div>
                  </th>
                );
              })}

              {/* Summary Stats Headers */}
              <th title="Total count: each Late (LT), Early Goer (EG), and Missing Punch (MP) counts as 1" style={{ width: `${layout.summary.lates}px`, backgroundColor: '#FFF5F5', color: '#991B1B', borderLeft: '2px solid #DC2626', borderBottom: '2px solid #B91C1C' }} className="px-1 py-1.5 text-center font-extrabold text-[10px] box-border whitespace-nowrap">
                LT/EG/MP
              </th>
              <th style={{ width: `${layout.summary.latCut}px`, backgroundColor: '#FFF5F5', color: '#991B1B', borderBottom: '2px solid #B91C1C' }} className="px-1 py-1.5 text-center border-r border-red-100 dark:border-white/10 font-extrabold text-[10px] box-border">
                LATE DED.
              </th>
              <th title="Leave Adjustment (+1 after 3 months + roundup once all monthly WOs are exhausted)" style={{ width: `${layout.summary.la}px`, backgroundColor: '#ECFDF5', color: '#047857', borderBottom: '2px solid #B91C1C' }} className="px-1 py-1.5 text-center border-r border-red-100 dark:border-white/10 font-extrabold text-[10px] box-border cursor-help">
                LA
              </th>
              <th title="Sunday Extra: unused monthly Weekly Offs earned as bonus extra days" style={{ width: `${layout.summary.se}px`, backgroundColor: '#EEF2FF', color: '#4338CA', borderBottom: '2px solid #B91C1C' }} className="px-1 py-1.5 text-center border-r border-red-100 dark:border-white/10 font-extrabold text-[10px] box-border cursor-help">
                SE
              </th>
              <th style={{ width: `${layout.summary.halfDays}px`, backgroundColor: '#FFF5F5', color: '#991B1B', borderBottom: '2px solid #B91C1C' }} className="px-1 py-1.5 text-center font-extrabold text-[10px] box-border">
                HALF DAYS
              </th>
              <th style={{ width: `${layout.summary.absent}px`, backgroundColor: '#FFF5F5', color: '#991B1B', borderBottom: '2px solid #B91C1C' }} className="px-1 py-1.5 text-center font-extrabold text-[10px] box-border">
                ABSENT
              </th>
              <th style={{ width: `${layout.summary.otHrs}px`, backgroundColor: '#FFF5F5', color: '#991B1B', borderBottom: '2px solid #B91C1C' }} className="px-1 py-1.5 text-center font-extrabold text-[10px] box-border">
                OT HRS
              </th>
              <th style={{ width: `${layout.summary.netDays}px`, backgroundColor: '#FEE2E2', color: '#991B1B', borderBottom: '2px solid #B91C1C' }} className="px-1.5 py-1.5 text-center font-black text-[10px] box-border">
                NET DAYS
              </th>
            </tr>
          </thead>

          {/* Table Body Groups */}
          <tbody className="divide-y divide-slate-100 dark:divide-white/[0.04]">
            {totalFilteredEmployees === 0 ? null : selectedDeptFilter === 'ALL' ? (
              filteredDepartments.flatMap(dept => dept.employees || []).map((emp, empIdx) => {
                const rowId = String(emp.punc || emp.empKey || emp.id || empIdx);
                const isHighlighted = highlightedEmpId && rowId === highlightedEmpId;
                return (
                  <MusterEmployeeRow
                    key={emp.empKey || emp.punc || empIdx}
                    emp={emp}
                    empIdx={empIdx}
                    rowId={rowId}
                    isHighlighted={isHighlighted}
                    isFlat={true}
                    dayMetaList={dayMetaList}
                    yearToUse={yearToUse}
                    selectedMonthIdx={selectedMonthIdx}
                    monthYear={curMonth.year}
                    hidePStatus={hidePStatus}
                    canInlineEdit={canInlineEdit}
                    isCellLockedForEdit={isCellLockedForEdit}
                    formatCellHoverTitle={formatCellHoverTitle}
                    isMobileView={isMobileView}
                    layout={layout}
                    onSelectCell={handleCellClick}
                    onOpenSummaryDrilldown={handleOpenSummaryDrilldown}
                    onEditEmployee={(targetEmp) => openModal('staffOverrideEditModal', { employee: targetEmp })}
                  />
                );
              })
            ) : (
              filteredDepartments.map(dept => {
                const isCollapsed = Boolean(dept.collapsed);
                return (
                  <React.Fragment key={dept.id}>
                    {/* Department Banner Header */}
                    <tr
                      onClick={() => toggleDepartment(dept.id)}
                      className="bg-red-50/85 hover:bg-red-100/75 dark:bg-slate-800/90 dark:hover:bg-slate-700/90 cursor-pointer border-y border-red-200/80 dark:border-white/10 transition group"
                    >
                      <td
                        colSpan={totalDays + (isMobileView ? 10 : 12)}
                        className="px-4 py-2.5 font-bold text-red-950 dark:text-slate-100 text-xs select-none"
                      >
                        <div className="sticky left-4 inline-flex items-center gap-3">
                          <i className={`fa-solid ${isCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'} text-xs text-red-500 group-hover:text-red-700 dark:group-hover:text-white transition`}></i>
                          <span className={`w-2.5 h-2.5 rounded-full ${dept.badgeColor || 'bg-red-600'}`}></span>
                          <span className="font-extrabold uppercase tracking-wide text-xs sm:text-sm">{dept.name}</span>
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-white dark:bg-white/10 text-red-700 dark:text-slate-300 border border-red-200/80 dark:border-white/10">
                            {(dept.employees || []).length} staff
                          </span>
                        </div>
                      </td>
                    </tr>

                    {/* Employees in Department */}
                    {!isCollapsed && (dept.employees || []).map((emp, empIdx) => {
                      const rowId = String(emp.punc || emp.empKey || emp.id || empIdx);
                      const isHighlighted = highlightedEmpId && rowId === highlightedEmpId;
                      return (
                        <MusterEmployeeRow
                          key={emp.empKey || emp.punc || empIdx}
                          emp={emp}
                          empIdx={empIdx}
                          rowId={rowId}
                          isHighlighted={isHighlighted}
                          isFlat={false}
                          dayMetaList={dayMetaList}
                          yearToUse={yearToUse}
                          selectedMonthIdx={selectedMonthIdx}
                          monthYear={curMonth.year}
                          hidePStatus={hidePStatus}
                          canInlineEdit={canInlineEdit}
                          isCellLockedForEdit={isCellLockedForEdit}
                          formatCellHoverTitle={formatCellHoverTitle}
                          isMobileView={isMobileView}
                          layout={layout}
                          onSelectCell={handleCellClick}
                          onOpenSummaryDrilldown={handleOpenSummaryDrilldown}
                          onEditEmployee={(targetEmp) => openModal('staffOverrideEditModal', { employee: targetEmp })}
                        />
                      );
                    })}
                  </React.Fragment>
                );
              }))}
          </tbody>
        </table>

        {totalFilteredEmployees === 0 && (
          <div className="sticky left-0 w-full px-4 py-16 flex flex-col items-center justify-center gap-2 text-center">
            <i className="fa-solid fa-calendar-xmark text-2xl text-slate-300 dark:text-slate-600"></i>
            <p className="text-sm font-bold text-slate-700 dark:text-slate-300">No attendance records found</p>
            <p className="text-xs text-slate-400 max-w-sm">
              No staff members are registered for this period. Add an employee in Employee Master to generate the attendance grid.
            </p>
          </div>
        )}
      </div>

      {/* ================= SUMMARY COLUMN DRILLDOWN POPUP ================= */}
      {summaryDrilldownData && (
        <ModalPortal>
          <div
            style={{ zIndex: 9998 }}
            className="fixed inset-0 flex items-center justify-center p-3 sm:p-5 bg-slate-950/45 backdrop-blur-xs"
            onClick={() => setSummaryDrilldown(null)}
          >
            <div
              style={{ width: 'min(640px, 96vw)', maxHeight: '88dvh' }}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-red-900/50 shadow-2xl overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div
                style={{ backgroundColor: '#FEF2F2', borderBottom: '1px solid #FECACA' }}
                className="px-4 py-3 flex items-center justify-between gap-2 shrink-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-black text-slate-900 truncate">
                      {summaryDrilldownData.emp.name}
                    </h3>
                    <span
                      style={{ backgroundColor: summaryDrilldownData.meta.bg, color: summaryDrilldownData.meta.accent, border: `1px solid ${summaryDrilldownData.meta.accent}33` }}
                      className="px-2 py-0.5 rounded-full text-[11px] font-mono font-extrabold shrink-0"
                    >
                      {summaryDrilldownData.meta.title}: {summaryDrilldownData.meta.value}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 font-medium truncate">
                    #{summaryDrilldownData.emp.punc || '—'} &bull; {summaryDrilldownData.emp.desig || 'Staff'} &bull; {curMonth.short} {yearToUse}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSummaryDrilldown(null)}
                  className="w-7 h-7 rounded-lg bg-white border border-red-200 text-slate-500 hover:text-red-600 flex items-center justify-center cursor-pointer shrink-0"
                  title="Close"
                >
                  <i className="fa-solid fa-xmark text-xs"></i>
                </button>
              </div>

              {/* Compact Summary Formula Strip */}
              <div
                style={{ backgroundColor: summaryDrilldownData.meta.bg, color: summaryDrilldownData.meta.accent, borderBottom: '1px solid #E2E8F0' }}
                className="px-4 py-2 text-[11.5px] font-mono font-bold shrink-0"
              >
                {summaryDrilldownData.meta.summary}
              </div>

              {/* Compact single-line day rows */}
              <div className="overflow-y-auto flex-1 custom-scrollbar">
                {summaryDrilldownData.rows.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500 font-medium">
                    No days matched for <strong>{summaryDrilldownData.meta.title}</strong> in {curMonth.short} {yearToUse}.
                  </div>
                ) : (
                  <table className="w-full border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-mono font-extrabold text-slate-600">
                      <tr>
                        <th className="px-3 py-1.5 text-left w-20">DATE</th>
                        <th className="px-2 py-1.5 text-center w-16">STATUS</th>
                        <th className="px-2 py-1.5 text-center w-28">IN / OUT</th>
                        <th className="px-2 py-1.5 text-left">DETAIL</th>
                        <th className="px-3 py-1.5 text-right w-20">COUNT</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {summaryDrilldownData.rows.map((row) => (
                        <tr
                          key={row.day}
                          onClick={() => {
                            if (canInlineEdit) {
                              const targetEmp = summaryDrilldownData.emp;
                              setSummaryDrilldown(null);
                              handleCellClick(targetEmp, row.day);
                            }
                          }}
                          className={`${canInlineEdit ? 'cursor-pointer hover:bg-red-50/70' : ''} transition`}
                          title={canInlineEdit ? 'Click to edit this day' : undefined}
                        >
                          <td className="px-3 py-1.5 font-mono font-bold text-slate-800 whitespace-nowrap">
                            {row.day} {curMonth.short} <span className="text-slate-400 font-medium">{row.dow}</span>
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${getStatusBg(row.code)} ${row.hasNote ? 'yh-note-corner' : ''}`}>
                              {row.code}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-center font-mono text-[10.5px] text-slate-600 whitespace-nowrap">
                            {row.inOut}
                          </td>
                          <td className="px-2 py-1.5 text-[11px] text-slate-700 truncate max-w-[200px]">
                            {row.detailText || '—'}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono font-extrabold text-slate-900 whitespace-nowrap">
                            {row.contribution}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[10.5px] text-slate-500 shrink-0">
                <span>Showing {summaryDrilldownData.rows.length} matching day(s)</span>
                {canInlineEdit && <span>Click any row to edit that day</span>}
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* ================= ATTENDANCE STATUS CARD (RED & WHITE SQUARE REFERENCE UI) ================= */}
      {editingCell && (
        <ModalPortal>
        <div
          style={{ zIndex: 9999 }}
          className="fixed inset-0 flex items-center justify-center p-3 sm:p-5 bg-slate-950/45 backdrop-blur-xs select-none"
          onClick={() => setEditingCell(null)}
        >
          <div
            style={{ width: 'min(620px, 96vw)', maxHeight: '96dvh' }}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200/80 dark:border-red-900/50 shadow-2xl p-4 space-y-2 animate-popover overflow-y-auto custom-scrollbar"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-red-100 dark:border-white/10">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200/80 dark:border-red-800/40 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                  <i className="fa-regular fa-calendar-check text-xs"></i>
                </div>
                <div className="min-w-0">
                  {openEmployeeFromPortal && editingCell.emp ? (
                    <button
                      type="button"
                      id="muster-card-emp-name-btn"
                      onClick={() => {
                        const targetEmp = editingCell.emp;
                        setEditingCell(null);
                        openEmployeeFromPortal(targetEmp, '', 'today', 'muster-matrix');
                      }}
                      className="text-left text-xs font-extrabold text-slate-900 dark:text-white hover:text-red-600 dark:hover:text-red-400 hover:underline leading-tight truncate inline-flex items-center gap-1.5 cursor-pointer transition max-w-full"
                      title={`Open ${editingCell.empName} dashboard`}
                    >
                      <span className="truncate">{editingCell.empName}</span>
                      <i className="fa-solid fa-arrow-up-right-from-square text-[9px] text-red-500 shrink-0"></i>
                    </button>
                  ) : (
                    <h3 className="text-xs font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                      {editingCell.empName}
                    </h3>
                  )}
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium leading-tight truncate">
                    Day {editingCell.day} ({curMonth.short || curMonth.name} {curMonth.year || yearToUse}) &bull; Yash Honda Muster
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="w-6 h-6 rounded-lg hover:bg-red-50 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-red-600 dark:hover:text-slate-200 transition cursor-pointer shrink-0"
                title="Close"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            {/* Biometric Punch Summary Bar (always visible so Absent & unmarked cells share the exact same layout) */}
            {(() => {
              const dd = editingCell.dayDetail || {};
              const punchLocs = Array.isArray(dd.punchLocations) && dd.punchLocations.length > 0
                ? Array.from(new Set(dd.punchLocations.map(p => (p && typeof p === 'object') ? (p.loc || p.location || p.time || '') : String(p || '')).filter(Boolean))).join(', ')
                : (dd.inLocation || dd.outLocation || editingCell.emp?.loc || '');
              const hasMetrics = (dd.lateMin > 0) || (dd.earlyMin > 0);
              return (
                <div className="px-2.5 py-2 rounded-xl bg-red-50/70 dark:bg-red-950/25 border border-red-200/80 dark:border-red-800/40 space-y-1.5">
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    <div className="bg-white dark:bg-slate-900/80 rounded-lg py-1.5 px-1.5 border border-red-100 dark:border-white/5">
                      <div className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Punch In</div>
                      <div className="text-[11px] font-black font-mono text-slate-800 dark:text-slate-100">{dd.inTime || '--'}</div>
                    </div>
                    <div className="bg-white dark:bg-slate-900/80 rounded-lg py-1.5 px-1.5 border border-red-100 dark:border-white/5">
                      <div className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Punch Out</div>
                      <div className="text-[11px] font-black font-mono text-slate-800 dark:text-slate-100">{dd.outTime || '--'}</div>
                    </div>
                    <div className="bg-white dark:bg-slate-900/80 rounded-lg py-1.5 px-1.5 border border-red-100 dark:border-white/5">
                      <div className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Duration</div>
                      <div className="text-[11px] font-black font-mono text-red-700 dark:text-red-300">{dd.duration || dd.totDuration || '--'}</div>
                    </div>
                  </div>
                  {(punchLocs || hasMetrics) && (
                    <div className="flex items-center justify-between gap-2 text-[9.5px] text-slate-600 dark:text-slate-300 px-0.5">
                      <span className="truncate">
                        <i className="fa-solid fa-location-dot text-red-500 mr-1"></i>
                        {punchLocs || 'Biometric'}
                      </span>
                      {hasMetrics && (
                        <span className="shrink-0 font-mono font-bold text-red-600 dark:text-red-400">
                          {dd.lateMin > 0 ? `L:${dd.lateMin}m` : ''}
                          {dd.lateMin > 0 && dd.earlyMin > 0 ? ' ' : ''}
                          {dd.earlyMin > 0 ? `E:${dd.earlyMin}m` : ''}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Applied Shift Timings (up to 3 assigned shifts) */}
            {editingCell.shiftTimings && editingCell.shiftTimings.length > 0 && (
              <div className="px-2.5 py-1.5 rounded-xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/80 dark:border-white/10">
                <div className="text-[8.5px] font-extrabold tracking-wider text-slate-400 dark:text-slate-500 uppercase mb-1 flex items-center gap-1">
                  <i className="fa-regular fa-clock text-red-500 text-[9px]"></i>
                  <span>Applied Shift{editingCell.shiftTimings.length > 1 ? 's' : ''}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {editingCell.shiftTimings.map((st, idx) => (
                    <span
                      key={st.id || idx}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold whitespace-nowrap ${st.isMatched
                        ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/50 text-red-700 dark:text-red-300'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                    >
                      <span>{st.label}</span>
                      {st.isSpecial && <SpecialShiftTag size="xs" compact />}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Current MP (Missing Punch) Notice when tapped cell is MP */}
            {/^(MP|MISS)/i.test(editingCell.rawVal || '') && (
              <div className="px-2 py-1 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 flex items-center gap-1.5 text-[10px] text-red-800 dark:text-red-200 leading-tight">
                <i className="fa-solid fa-triangle-exclamation text-red-600 shrink-0"></i>
                <span>
                  <strong className="font-extrabold">MP = Missing Punch</strong> (1 punch recorded)
                  {(editingCell.dayDetail?.inTime || editingCell.dayDetail?.outTime) && (
                    <span className="ml-1 font-mono font-bold">
                      ({editingCell.dayDetail?.inTime ? `IN ${editingCell.dayDetail.inTime}` : `OUT ${editingCell.dayDetail.outTime}`})
                    </span>
                  )}
                </span>
              </div>
            )}

            {/* Auto-Absent after 60m shift grace notice */}
            {editingCell.dayDetail?.autoAbsentShiftMissed && (editingCell.rawVal || '').toUpperCase() === 'A' && (
              <div className="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 flex items-center gap-1.5 text-[10px] text-rose-800 dark:text-rose-200 leading-tight">
                <i className="fa-regular fa-clock text-rose-600 shrink-0"></i>
                <span>
                  <strong className="font-extrabold">Auto-Marked Absent</strong> (no punch within {editingCell.dayDetail.cutoffMinutes || 60}m of shift{editingCell.dayDetail.shiftStart ? ` ${editingCell.dayDetail.shiftStart}` : ''})
                </span>
              </div>
            )}

            {/* SECTION 1: ATTENDANCE STATUS */}
            <div>
              <h4 className="text-[9px] font-extrabold tracking-wider text-slate-400 dark:text-slate-500 uppercase mb-1">
                ATTENDANCE STATUS
              </h4>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyStatusCode('P')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${editingCell.rawVal === 'P'
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                    }`}
                >
                  <i className="fa-solid fa-check text-[10px]"></i>
                  <span>Present (P)</span>
                </button>

                <button
                  type="button"
                  onClick={() => applyStatusCode('A')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${editingCell.rawVal === 'A'
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                    }`}
                >
                  <i className="fa-solid fa-xmark text-[10px]"></i>
                  <span>Absent (A)</span>
                </button>

                <button
                  type="button"
                  onClick={() => applyStatusCode('HD')}
                  title="HD stands for Half Day (H = Holiday)"
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${editingCell.rawVal === 'HD'
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                    }`}
                >
                  <i className="fa-solid fa-hourglass-half text-[10px]"></i>
                  <span>Half Day (HD)</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 mt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMinuteMode('LT');
                    setIsLateMode(true);
                    if (!customLateMins) setCustomLateMins('15');
                  }}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${(minuteMode === 'LT' && isLateMode) || (editingCell.rawVal || '').startsWith('LT')
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                    }`}
                >
                  <i className="fa-solid fa-clock text-[10px]"></i>
                  <span>Late (LT)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMinuteMode('EG');
                    setIsLateMode(false);
                    if (!customEarlyMins) setCustomEarlyMins('15');
                  }}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${minuteMode === 'EG' || (editingCell.rawVal || '').startsWith('EG')
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                    }`}
                >
                  <i className="fa-solid fa-person-walking-arrow-right text-[10px]"></i>
                  <span>Early (EG)</span>
                </button>

                <button
                  type="button"
                  onClick={() => applyStatusCode('WO')}
                  title="Mark day as Weekly Off (WO)"
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${/^(WO|SWO)$/i.test(editingCell.rawVal || '')
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                    }`}
                >
                  <i className="fa-regular fa-calendar-xmark text-[10px]"></i>
                  <span>Week Off (WO)</span>
                </button>
              </div>
            </div>

            {/* SECTION 2: LATE / EARLY GOER MINUTES */}
            {(() => {
              const isEg = minuteMode === 'EG';
              const activeMins = isEg ? customEarlyMins : customLateMins;
              const setActiveMins = isEg ? setCustomEarlyMins : setCustomLateMins;
              return (
                <div className="p-2 rounded-xl bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800/40 space-y-1.5">
                  <div className="flex items-center gap-1 text-[9px] font-black text-red-700 dark:text-red-400 uppercase tracking-wider">
                    <i className={`fa-solid ${isEg ? 'fa-person-walking-arrow-right' : 'fa-clock'} text-[10px]`}></i>
                    <span>{isEg ? 'EARLY GOER MINUTES' : 'LATE MINUTES'}</span>
                  </div>

                  <div className="grid grid-cols-5 gap-1">
                    {[15, 20, 30, 45, 60].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => {
                          if (!isEg) setIsLateMode(true);
                          setActiveMins(String(mins));
                        }}
                        className={`py-1 rounded-md border text-xs font-bold transition active:scale-95 text-center cursor-pointer ${String(activeMins) === String(mins)
                          ? 'yh-active-pill border-red-600'
                          : 'bg-white dark:bg-slate-900 border-red-200 dark:border-red-800/50 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:border-red-300 hover:text-red-700'
                          }`}
                      >
                        {mins}m
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <input
                        type="number"
                        min="1"
                        max="360"
                        value={activeMins}
                        onChange={(e) => {
                          if (!isEg) setIsLateMode(true);
                          setActiveMins(e.target.value);
                        }}
                        placeholder="Custom (e.g. 20)"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSetLate();
                        }}
                        className="w-full py-1 px-2 pr-9 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800/50 rounded-md text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-red-500 font-mono"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-bold text-slate-400 pointer-events-none">
                        mins
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSetLate()}
                      className="yh-btn-primary px-3 py-1 active:scale-95 font-extrabold text-xs rounded-md transition cursor-pointer shrink-0"
                    >
                      Save Changes
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* SECTION 5: DYNAMIC RULE GRACE TIME & MISSING PUNCH */}
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800/40">
              <div
                className="text-[10px] text-slate-600 dark:text-slate-300 leading-tight flex items-center gap-1 min-w-0"
                title="Grace minutes configured by Admin in Setup -> Rules & Regulation"
              >
                <i className="fa-regular fa-hourglass-half text-red-500 text-[10px] shrink-0"></i>
                <span className="font-bold text-slate-700 dark:text-slate-200 shrink-0">Grace:</span>
                <span className="font-mono font-extrabold text-red-700 dark:text-red-300">
                  Late {Number.isFinite(Number(rules?.lateGraceMinutes)) ? Number(rules.lateGraceMinutes) : 0}m &bull; Early {Number.isFinite(Number(rules?.earlyGraceMinutes)) ? Number(rules.earlyGraceMinutes) : 0}m
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyStatusCode('HWO')}
                  title="Half Weekly Off (0.5 WO + 0.5 worked)"
                  className={`py-1 px-2 rounded-md border text-[10px] font-bold flex items-center gap-1 whitespace-nowrap transition active:scale-95 shrink-0 cursor-pointer ${editingCell.rawVal === 'HWO'
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/50 hover:bg-indigo-50'
                    }`}
                >
                  <i className="fa-solid fa-circle-half-stroke text-[10px]"></i>
                  <span>Half WO (HWO)</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyStatusCode('MP')}
                  className={`py-1 px-2 rounded-md border text-[10px] font-bold flex items-center gap-1 whitespace-nowrap transition active:scale-95 shrink-0 cursor-pointer ${editingCell.rawVal === 'MP'
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/50 hover:bg-red-50'
                    }`}
                >
                  <i className="fa-solid fa-fingerprint text-[10px]"></i>
                  <span>Miss Punch (MP)</span>
                </button>
              </div>
            </div>

            {/* SECTION 6: COMMENT / NOTE (visible on hover with red corner indicator) */}
            <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[9px] font-black text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                <span className="inline-flex items-center gap-1">
                  <i className="fa-solid fa-comment-dots text-red-600 text-[10px]"></i>
                  <span>Comment / Note (shown on hover)</span>
                </span>
                {editingCell.dayDetail?.noteBy && editingCell.dayDetail?.note && (
                  <span className="font-semibold normal-case text-slate-400">by {editingCell.dayDetail.noteBy}</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="muster-cell-note-input"
                  type="text"
                  maxLength={250}
                  value={cellNoteDraft}
                  onChange={(e) => setCellNoteDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveNote();
                  }}
                  placeholder="Add note (e.g., Traffic jam, approved early exit)..."
                  className="flex-1 min-w-0 py-1 px-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-md text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-red-500"
                />
                {Boolean(editingCell.dayDetail?.note) && (
                  <button
                    type="button"
                    onClick={handleClearNote}
                    title="Delete note"
                    className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-500 hover:text-red-600 hover:border-red-300 text-xs transition cursor-pointer shrink-0"
                  >
                    <i className="fa-regular fa-trash-can text-[10px]"></i>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSaveNote}
                  style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                  className="px-2.5 py-1 rounded-md font-extrabold text-[11px] hover:opacity-90 active:scale-95 transition cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Save Note
                </button>
              </div>
            </div>

            {/* FOOTER: CLEAR STATUS & AUTO-RECALCULATED */}
            <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-white/5">
              <button
                type="button"
                onClick={handleClearStatus}
                className="text-[11px] font-semibold text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 transition flex items-center gap-1 cursor-pointer"
              >
                <i className="fa-regular fa-trash-can text-[10px]"></i>
                <span>Clear Status</span>
              </button>

              <div className="flex items-center gap-1 text-[10px] font-medium text-slate-400">
                <i className="fa-solid fa-bolt text-red-500 text-[10px]"></i>
                <span>Auto-recalculated</span>
              </div>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}