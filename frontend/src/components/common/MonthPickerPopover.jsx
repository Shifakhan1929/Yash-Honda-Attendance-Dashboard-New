// Interactive Calendar-Style Month Picker Popover
// Supports 12-month grid, year navigation, outside click dismiss, and responsive mobile/desktop

import React, { useState, useEffect, useRef } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { MONTHS, CURRENT_YEAR, ACTIVE_MONTH_IDX } from '../../utils/constants';

export default function MonthPickerPopover({ compact = false }) {
  const { selectedMonthIdx, selectedYear, switchMonth } = useOrgStore();

  const [isOpen, setIsOpen] = useState(false);
  const [viewYear, setViewYear] = useState(Number(selectedYear || CURRENT_YEAR));

  const popoverRef = useRef(null);

  // Sync view year whenever selectedYear changes or popover opens
  useEffect(() => {
    if (isOpen) {
      setViewYear(Number(selectedYear || CURRENT_YEAR));
    }
  }, [isOpen, selectedYear]);

  // Handle outside click & touch to dismiss
  useEffect(() => {
    if (!isOpen) return;

    function handleOutsideClick(e) {
      if (popoverRef.current && !popoverRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    }

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleSelectMonth = (idx) => {
    switchMonth(idx, viewYear);
    setIsOpen(false);
  };

  const handleJumpCurrent = () => {
    switchMonth(ACTIVE_MONTH_IDX, CURRENT_YEAR);
    setViewYear(CURRENT_YEAR);
    setIsOpen(false);
  };

  const curMonthObj = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov' };
  const curYear = selectedYear || CURRENT_YEAR;

  const btnId = compact ? 'mobile-month-picker-btn' : 'month-picker-btn';
  const dropdownId = compact ? 'mobile-month-picker-dropdown' : 'month-picker-dropdown';
  const displayId = compact ? 'mobile-month-picker-display' : 'month-picker-display';
  const optPrefix = compact ? 'mobile-month-opt-' : 'month-opt-';
  const prevYearId = compact ? 'mobile-month-picker-prev-year' : 'month-picker-prev-year';
  const nextYearId = compact ? 'mobile-month-picker-next-year' : 'month-picker-next-year';
  const yearLabelId = compact ? 'mobile-month-picker-year-label' : 'month-picker-year-label';
  const todayBtnId = compact ? 'mobile-month-picker-today-btn' : 'month-picker-today-btn';

  return (
    <div className="relative inline-block" ref={popoverRef}>
      {/* Trigger Button */}
      <button
        id={btnId}
        data-testid="month-picker-trigger"
        type="button"
        aria-label="Select attendance month and year"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(prev => !prev)}
        className={`inline-flex items-center gap-2 rounded-xl border border-slate-200/90 dark:border-white/10 font-bold transition-all cursor-pointer shadow-2xs select-none active:scale-95 ${
          compact
            ? 'px-2 py-1 text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
            : 'px-3 py-1 text-xs bg-slate-100/90 hover:bg-slate-200/90 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
        } ${isOpen ? 'ring-2 ring-rose-500/40 border-rose-400 dark:border-rose-500' : ''}`}
        title="Choose attendance month and year"
      >
        <i className="fa-regular fa-calendar text-[11px] text-rose-500"></i>
        <span id={displayId} className="tracking-tight whitespace-nowrap">
          {compact ? `${curMonthObj.short} ${curYear}` : `${curMonthObj.name} ${curYear}`}
        </span>
        <i
          className={`fa-solid fa-chevron-down text-[9px] text-slate-400 transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        ></i>
      </button>

      {/* Backdrop overlay for mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-[99] md:hidden"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Floating Calendar-Style Popover Dialog */}
      {isOpen && (
        <div
          id={dropdownId}
          role="dialog"
          aria-label="Month and year picker"
          className="fixed md:absolute left-1/2 -translate-x-1/2 md:left-auto md:translate-x-0 md:right-0 top-20 md:top-full mt-2 w-[310px] md:w-[320px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 shadow-2xl p-3.5 z-[100] animate-popover"
        >
          {/* Header: Year navigation */}
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/10">
            <button
              id={prevYearId}
              type="button"
              aria-label="Previous Year"
              onClick={() => setViewYear(y => y - 1)}
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition cursor-pointer active:scale-95"
              title="Previous Year"
            >
              <i className="fa-solid fa-chevron-left text-xs"></i>
            </button>

            <div className="flex items-center gap-1.5 font-extrabold text-sm text-slate-900 dark:text-white">
              <i className="fa-solid fa-calendar-days text-rose-500 text-xs"></i>
              <span id={yearLabelId}>{viewYear}</span>
            </div>

            <button
              id={nextYearId}
              type="button"
              aria-label="Next Year"
              onClick={() => setViewYear(y => y + 1)}
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition cursor-pointer active:scale-95"
              title="Next Year"
            >
              <i className="fa-solid fa-chevron-right text-xs"></i>
            </button>
          </div>

          {/* 12 Months Grid */}
          <div className="grid grid-cols-3 gap-2 py-3" role="grid">
            {MONTHS.map((m, idx) => {
              const isSelected = selectedMonthIdx === idx && Number(curYear) === Number(viewYear);
              const isCurrentCalMonth = idx === ACTIVE_MONTH_IDX && viewYear === CURRENT_YEAR;

              return (
                <button
                  key={idx}
                  id={`${optPrefix}${idx}`}
                  data-month-idx={idx}
                  type="button"
                  onClick={() => handleSelectMonth(idx)}
                  className={`py-2.5 px-2 rounded-xl text-xs flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer relative select-none ${
                    isSelected
                      ? 'bg-rose-600 text-white font-extrabold shadow-sm ring-2 ring-rose-300 dark:ring-rose-900 scale-102'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold border border-transparent hover:border-slate-200 dark:hover:border-white/5'
                  }`}
                  title={`${m.name} ${viewYear}`}
                >
                  <span className="text-[13px] leading-none">{m.short}</span>
                  <span
                    className={`text-[9px] font-mono leading-none ${
                      isSelected ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </span>

                  {/* Dot indicator for real current calendar month */}
                  {isCurrentCalMonth && !isSelected && (
                    <span
                      className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-rose-500"
                      title="Current Calendar Month"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Footer: Jump to Current Month */}
          <div className="pt-2.5 border-t border-slate-100 dark:border-white/10 flex items-center justify-between text-xs">
            <button
              id={todayBtnId}
              type="button"
              onClick={handleJumpCurrent}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
            >
              <i className="fa-solid fa-clock-rotate-left text-[10px]"></i>
              <span>Current (Nov {CURRENT_YEAR})</span>
            </button>

            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
