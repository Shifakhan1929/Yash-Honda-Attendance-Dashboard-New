import React, { useState, useEffect, useRef } from 'react';

/**
 * Convert fractional decimal hours (e.g. 7.75, 4.1667) to exact { hours, minutes, totalMinutes }.
 */
export function decimalHoursToHm(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  const totalMinutes = Math.round(num * 60);
  return {
    hours: Math.floor(totalMinutes / 60),
    minutes: totalMinutes % 60,
    totalMinutes
  };
}

/**
 * Convert (hours, minutes) back to normalized decimal hours (4-decimal precision for exact minute round-trips).
 */
export function hmToDecimalHours(hours, minutes) {
  const h = Math.max(0, Math.floor(Number(hours) || 0));
  const m = Math.max(0, Math.min(59, Math.floor(Number(minutes) || 0)));
  const totalMinutes = h * 60 + m;
  return Math.round((totalMinutes / 60) * 10000) / 10000;
}

/**
 * Format fractional hours as concise duration label (e.g. 4.5 -> "4h 30m", 4 -> "4h").
 */
export function formatDurationHm(val, { alwaysShowMinutes = false } = {}) {
  const hm = decimalHoursToHm(val);
  if (!hm) return '0h';
  if (hm.minutes === 0 && !alwaysShowMinutes) return `${hm.hours}h`;
  return `${hm.hours}h ${String(hm.minutes).padStart(2, '0')}m`;
}

/**
 * Paired Hours + Minutes segmented duration field ([ hh ] h : [ mm ] m).
 * Internally stores/emits standard fractional hours for full backend parity while
 * eliminating mental decimal conversions like 7.75 or 4.17 for admins.
 */
export default function DurationHmInput({
  id,
  value,
  defaultValue = null,
  onChange,
  minMinutes = 0,
  maxMinutes = 720,
  allowEmpty = false,
  disabled = false,
  compact = false,
  accent = 'indigo',
  hoursAriaLabel = 'Hours',
  minutesAriaLabel = 'Minutes'
}) {
  const isEditingRef = useRef(false);

  const syncStrings = (rawVal) => {
    const hm = decimalHoursToHm(rawVal);
    if (!hm || (allowEmpty && hm.totalMinutes === 0)) {
      return { h: '', m: '' };
    }
    return {
      h: String(hm.hours),
      m: String(hm.minutes).padStart(2, '0')
    };
  };

  const [hText, setHText] = useState(() => syncStrings(value).h);
  const [mText, setMText] = useState(() => syncStrings(value).m);

  useEffect(() => {
    if (isEditingRef.current) return;
    const synced = syncStrings(value);
    setHText(synced.h);
    setMText(synced.m);
  }, [value, allowEmpty]);

  const defHm = decimalHoursToHm(defaultValue);
  const hPlaceholder = defHm ? String(defHm.hours) : '0';
  const mPlaceholder = defHm ? String(defHm.minutes).padStart(2, '0') : '00';

  const emitDraft = (nextHStr, nextMStr) => {
    if (!onChange) return;
    if (allowEmpty && nextHStr === '' && nextMStr === '') {
      onChange('');
      return;
    }
    const hVal = nextHStr === '' ? 0 : Math.max(0, parseInt(nextHStr, 10) || 0);
    const mVal = nextMStr === '' ? 0 : Math.max(0, Math.min(59, parseInt(nextMStr, 10) || 0));
    const total = hVal * 60 + mVal;
    if (allowEmpty && total === 0) {
      onChange('');
      return;
    }
    onChange(hmToDecimalHours(hVal, mVal));
  };

  const handleHoursChange = (e) => {
    const raw = e.target.value.replace(/\D/g, '').slice(0, 2);
    setHText(raw);
    emitDraft(raw, mText);
  };

  const handleMinutesChange = (e) => {
    let raw = e.target.value.replace(/\D/g, '').slice(0, 2);
    if (raw !== '' && parseInt(raw, 10) > 59) {
      raw = '59';
    }
    setMText(raw);
    emitDraft(hText, raw);
  };

  const stepTotalMinutes = (delta) => {
    if (disabled) return;
    const curHm = decimalHoursToHm(value) || defHm || { totalMinutes: minMinutes || 60 };
    const nextTotal = Math.max(minMinutes, Math.min(maxMinutes, curHm.totalMinutes + delta));
    const nh = Math.floor(nextTotal / 60);
    const nm = nextTotal % 60;
    setHText(String(nh));
    setMText(String(nm).padStart(2, '0'));
    if (onChange) onChange(hmToDecimalHours(nh, nm));
  };

  const handleContainerFocus = () => {
    isEditingRef.current = true;
  };

  const handleContainerBlur = (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    isEditingRef.current = false;

    if (allowEmpty && hText === '' && mText === '') {
      if (onChange) onChange('');
      return;
    }

    const hVal = hText === '' ? 0 : Math.max(0, parseInt(hText, 10) || 0);
    const mVal = mText === '' ? 0 : Math.max(0, Math.min(59, parseInt(mText, 10) || 0));
    let total = hVal * 60 + mVal;

    if (allowEmpty && total === 0) {
      setHText('');
      setMText('');
      if (onChange) onChange('');
      return;
    }

    if (Number.isFinite(minMinutes)) total = Math.max(minMinutes, total);
    if (Number.isFinite(maxMinutes) && maxMinutes > 0) total = Math.min(maxMinutes, total);

    const finalH = Math.floor(total / 60);
    const finalM = total % 60;
    setHText(String(finalH));
    setMText(String(finalM).padStart(2, '0'));
    if (onChange) onChange(hmToDecimalHours(finalH, finalM));
  };

  const ringClass = accent === 'rose'
    ? 'focus-within:border-rose-400 focus-within:ring-rose-500/20'
    : accent === 'amber'
      ? 'focus-within:border-amber-400 focus-within:ring-amber-500/20'
      : accent === 'emerald'
        ? 'focus-within:border-emerald-400 focus-within:ring-emerald-500/20'
        : 'focus-within:border-indigo-400 focus-within:ring-indigo-500/20';

  return (
    <div
      id={id}
      onFocus={handleContainerFocus}
      onBlur={handleContainerBlur}
      className={`flex items-center bg-white dark:bg-black/30 border border-slate-200 dark:border-white/10 transition focus-within:ring-2 ${ringClass} ${
        compact ? 'rounded-lg px-2 py-1' : 'rounded-xl px-2.5 py-1.5'
      } ${disabled ? 'opacity-60 pointer-events-none' : ''}`}
    >
      {!compact && (
        <i className="fa-regular fa-clock text-[11px] text-slate-400 mr-2 shrink-0"></i>
      )}

      <div className="flex items-center flex-1 justify-center gap-1 min-w-0">
        <input
          type="text"
          inputMode="numeric"
          aria-label={hoursAriaLabel}
          disabled={disabled}
          value={hText}
          placeholder={allowEmpty ? hPlaceholder : '0'}
          onChange={handleHoursChange}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              stepTotalMinutes(60);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              stepTotalMinutes(-60);
            }
          }}
          className={`${compact ? 'w-8 text-xs' : 'w-9 text-[13px]'} text-center font-mono font-bold text-slate-800 dark:text-slate-100 bg-transparent outline-none placeholder:text-slate-400 placeholder:font-normal`}
        />
        <span className="text-[10px] font-bold text-slate-400 select-none">hr</span>

        <span className="text-xs font-extrabold text-slate-300 dark:text-slate-600 px-0.5 select-none">:</span>

        <input
          type="text"
          inputMode="numeric"
          aria-label={minutesAriaLabel}
          disabled={disabled}
          value={mText}
          placeholder={allowEmpty ? mPlaceholder : '00'}
          onChange={handleMinutesChange}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 15 : 5;
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              stepTotalMinutes(step);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              stepTotalMinutes(-step);
            }
          }}
          className={`${compact ? 'w-8 text-xs' : 'w-9 text-[13px]'} text-center font-mono font-bold text-slate-800 dark:text-slate-100 bg-transparent outline-none placeholder:text-slate-400 placeholder:font-normal`}
        />
        <span className="text-[10px] font-bold text-slate-400 select-none">min</span>
      </div>
    </div>
  );
}
