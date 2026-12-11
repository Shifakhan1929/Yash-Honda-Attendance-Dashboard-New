// Radial Shift Clock Picker Modal matching dashboard-v1.html lines 2118-2273

import React, { useState, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';

export default function ClockPickerModal() {
  const { activeModal, closeModal, toast } = useModal();
  const isOpen = activeModal?.id === 'clockPickerModal';
  const targetTitle = activeModal?.payload?.title || 'Set Shift Time';
  const onTimeSelected = activeModal?.payload?.onSelect;

  const [hour, setHour] = useState(9);
  const [minute, setMinute] = useState(30);
  const [period, setPeriod] = useState('AM');
  const [mode, setMode] = useState('hour'); // 'hour' | 'minute'

  useEffect(() => {
    if (activeModal?.payload?.initialTime) {
      const match = String(activeModal.payload.initialTime).match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
      if (match) {
        setHour(parseInt(match[1], 10) || 9);
        setMinute(parseInt(match[2], 10) || 30);
        if (match[3]) setPeriod(match[3].toUpperCase());
      }
    }
  }, [activeModal]);

  if (!isOpen) return null;

  const handleApply = () => {
    const formatted = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${period}`;
    if (onTimeSelected) {
      onTimeSelected(formatted);
    }
    toast(`Set shift time to ${formatted}`, 'success');
    closeModal();
  };

  const setPreset = (h, m, p) => {
    setHour(h);
    setMinute(m);
    setPeriod(p);
  };

  return (
    <div id="clockPickerModal" style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4">
      <div onClick={closeModal} className="absolute inset-0 bg-slate-950/45 backdrop-blur-md"></div>

      <div className="relative w-full max-w-sm rounded-[28px] p-px bg-gradient-to-b from-white/80 to-white/20 dark:from-white/20 dark:to-white/5 shadow-2xl animate-popover">
        <div className="rounded-[calc(1.75rem-1px)] p-6 bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl text-slate-900 dark:text-white flex flex-col items-center">
          {/* Header */}
          <div className="w-full flex items-center justify-between border-b border-slate-100 dark:border-white/10 pb-3 mb-4">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center text-xs">
                <i className="fa-regular fa-clock"></i>
              </span>
              <span className="text-xs font-bold text-slate-900 dark:text-white tracking-tight">{targetTitle}</span>
            </div>
            <button
              type="button"
              onClick={closeModal}
              className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center cursor-pointer"
            >
              <i className="fa-solid fa-xmark text-xs"></i>
            </button>
          </div>

          {/* Readout Display */}
          <div className="flex items-center justify-center gap-3 mb-4">
            <div className="flex items-center bg-slate-100/90 dark:bg-slate-800 p-1.5 rounded-2xl ring-1 ring-slate-200/80 dark:ring-white/10">
              <button
                type="button"
                onClick={() => setHour(prev => prev > 1 ? prev - 1 : 12)}
                className="w-7 h-8 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-minus text-[10px]"></i>
              </button>
              <button
                type="button"
                onClick={() => setMode('hour')}
                className={`px-3 py-1 rounded-xl font-mono text-2xl font-black transition cursor-pointer ${
                  mode === 'hour' ? 'bg-slate-950 text-white dark:bg-white dark:text-slate-950 shadow-md' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {String(hour).padStart(2, '0')}
              </button>
              <span className="font-mono text-xl font-extrabold text-slate-400 px-1">:</span>
              <button
                type="button"
                onClick={() => setMode('minute')}
                className={`px-3 py-1 rounded-xl font-mono text-2xl font-black transition cursor-pointer ${
                  mode === 'minute' ? 'bg-slate-950 text-white dark:bg-white dark:text-slate-950 shadow-md' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {String(minute).padStart(2, '0')}
              </button>
              <button
                type="button"
                onClick={() => setHour(prev => prev < 12 ? prev + 1 : 1)}
                className="w-7 h-8 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-plus text-[10px]"></i>
              </button>
            </div>

            {/* AM / PM Toggle */}
            <div className="flex flex-col bg-slate-100/90 dark:bg-slate-800 p-1 rounded-xl gap-1 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setPeriod('AM')}
                className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                  period === 'AM' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                AM
              </button>
              <button
                type="button"
                onClick={() => setPeriod('PM')}
                className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                  period === 'PM' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                PM
              </button>
            </div>
          </div>

          {/* Quick Presets */}
          <div className="w-full flex items-center justify-center gap-1.5 flex-wrap mb-4 text-[10.5px] font-bold">
            <button
              type="button"
              onClick={() => setPreset(9, 30, 'AM')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/5 hover:bg-slate-200 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              09:30 AM
            </button>
            <button
              type="button"
              onClick={() => setPreset(1, 30, 'PM')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/5 hover:bg-slate-200 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              01:30 PM
            </button>
            <button
              type="button"
              onClick={() => setPreset(7, 30, 'PM')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/5 hover:bg-slate-200 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              07:30 PM
            </button>
            <button
              type="button"
              onClick={() => setPreset(8, 0, 'PM')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/5 hover:bg-slate-200 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              08:00 PM
            </button>
          </div>

          {/* Footer Apply */}
          <button
            type="button"
            onClick={handleApply}
            className="w-full py-2.5 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-900 font-bold text-xs shadow-lg transition cursor-pointer"
          >
            Apply Shift Time
          </button>
        </div>
      </div>
    </div>
  );
}
