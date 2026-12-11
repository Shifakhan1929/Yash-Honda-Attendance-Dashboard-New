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
        style={{
          backgroundColor: isOpen ? '#FEF2F2' : '#FFFFFF',
          border: isOpen ? '1.5px solid #DC2626' : '1px solid #FECACA',
          color: '#991B1B'
        }}
        className={`inline-flex items-center gap-2 rounded-xl font-bold transition-all cursor-pointer shadow-2xs select-none active:scale-95 hover:bg-red-50 ${
          compact ? 'min-h-[40px] px-3 py-2 text-xs' : 'px-3 py-1 text-xs'
        }`}
        title="Choose attendance month and year"
      >
        <i style={{ color: '#DC2626' }} className="fa-regular fa-calendar text-[11px]"></i>
        <span id={displayId} className="tracking-tight whitespace-nowrap">
          {compact ? `${curMonthObj.short} ${curYear}` : `${curMonthObj.name} ${curYear}`}
        </span>
        <i
          style={{ color: '#DC2626' }}
          className={`fa-solid fa-chevron-down text-[9px] transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        ></i>
      </button>

      {/* Backdrop overlay for mobile */}
      {isOpen && (
        <div
          style={{ zIndex: 9998 }}
          className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs md:hidden"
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
          style={{
            backgroundColor: '#FFFFFF',
            border: '1.5px solid #FECACA',
            boxShadow: '0 20px 42px -12px rgba(220, 38, 38, 0.22)',
            zIndex: 9999,
            width: 'min(320px, calc(100vw - 1rem))'
          }}
          className="fixed md:absolute left-1/2 -translate-x-1/2 md:left-auto md:translate-x-0 md:right-0 top-24 md:top-full mt-2 rounded-2xl p-3.5 animate-popover"
        >
          {/* Header: Year navigation */}
          <div style={{ borderBottom: '1px solid #FEE2E2' }} className="flex items-center justify-between pb-3">
            <button
              id={prevYearId}
              type="button"
              aria-label="Previous Year"
              onClick={() => setViewYear(y => y - 1)}
              style={{ color: '#991B1B' }}
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-red-50 transition cursor-pointer active:scale-95"
              title="Previous Year"
            >
              <i className="fa-solid fa-chevron-left text-xs"></i>
            </button>

            <div style={{ color: '#0F172A' }} className="flex items-center gap-1.5 font-extrabold text-sm">
              <i style={{ color: '#DC2626' }} className="fa-solid fa-calendar-days text-xs"></i>
              <span id={yearLabelId}>{viewYear}</span>
            </div>

            <button
              id={nextYearId}
              type="button"
              aria-label="Next Year"
              onClick={() => setViewYear(y => y + 1)}
              style={{ color: '#991B1B' }}
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-red-50 transition cursor-pointer active:scale-95"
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
                  style={
                    isSelected
                      ? {
                          backgroundColor: '#DC2626',
                          color: '#FFFFFF',
                          boxShadow: '0 4px 12px -2px rgba(220, 38, 38, 0.4)',
                          border: '1.5px solid #B91C1C'
                        }
                      : {
                          backgroundColor: '#FFFBFB',
                          color: '#7F1D1D',
                          border: '1px solid #FEE2E2'
                        }
                  }
                  className="py-2.5 px-2 rounded-xl text-xs flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer relative select-none hover:bg-red-50 font-bold"
                  title={`${m.name} ${viewYear}`}
                >
                  <span className="text-[13px] leading-none font-extrabold">{m.short}</span>
                  <span
                    style={{ color: isSelected ? 'rgba(255,255,255,0.85)' : '#DC2626' }}
                    className="text-[9px] font-mono leading-none"
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </span>

                  {/* Dot indicator for real current calendar month */}
                  {isCurrentCalMonth && !isSelected && (
                    <span
                      style={{ backgroundColor: '#DC2626' }}
                      className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full"
                      title="Current Calendar Month"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Footer: Jump to Current Month */}
          <div style={{ borderTop: '1px solid #FEE2E2' }} className="pt-2.5 flex items-center justify-between text-xs">
            <button
              id={todayBtnId}
              type="button"
              onClick={handleJumpCurrent}
              style={{ color: '#DC2626' }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold hover:bg-red-50 transition cursor-pointer"
            >
              <i className="fa-solid fa-clock-rotate-left text-[10px]"></i>
              <span>Current ({MONTHS[ACTIVE_MONTH_IDX]?.short || 'Current'} {CURRENT_YEAR})</span>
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
