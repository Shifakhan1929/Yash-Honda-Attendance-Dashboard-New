import React from 'react';
import { isSpecialShiftObj } from '../../utils/shiftHelpers';
import SpecialShiftTag from './SpecialShiftTag';

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function formatTime12h(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return hhmm || '';
  const [hStr, mStr] = hhmm.split(':');
  let h = parseInt(hStr, 10);
  const suffix = h >= 12 ? 'PM' : 'AM';
  if (h === 0) h = 12;
  else if (h > 12) h -= 12;
  return `${String(h).padStart(2, '0')}:${mStr} ${suffix}`;
}

export default function MultiShiftSelector({
  value = [],
  onChange,
  shifts = [],
  disabled = false,
  compact = false,
  hideDays = false
}) {
  const activeShifts = (shifts || []).filter(s => s.is_active);
  const allShiftsMap = new Map((shifts || []).map(s => [s.shift_id, s]));
  const assignments = Array.isArray(value) ? value : [];
  const selectedIds = new Set(assignments.map(a => a.shiftId));

  const handleAddShift = () => {
    if (disabled || assignments.length >= 3) return;
    const available = activeShifts.find(s => !selectedIds.has(s.shift_id));
    if (!available) return;
    const next = [
      ...assignments,
      {
        shiftId: available.shift_id,
        isPrimary: assignments.length === 0,
        applicableDays: [...ALL_DAYS]
      }
    ];
    onChange(next);
  };

  const handleRemoveShift = (idx) => {
    if (disabled || assignments.length <= 1) return;
    const next = assignments.filter((_, i) => i !== idx);
    if (next.length > 0 && !next.some(a => a.isPrimary)) {
      next[0] = { ...next[0], isPrimary: true };
    }
    onChange(next);
  };

  const handleChangeShiftId = (idx, newShiftId) => {
    if (disabled) return;
    if (assignments.some((a, i) => i !== idx && a.shiftId === newShiftId)) {
      return; // Prevent duplicates
    }
    const next = assignments.map((a, i) => (i === idx ? { ...a, shiftId: newShiftId } : a));
    onChange(next);
  };

  const handleSetPrimary = (idx) => {
    if (disabled) return;
    const next = assignments.map((a, i) => ({ ...a, isPrimary: i === idx }));
    onChange(next);
  };

  const canAddMore = assignments.length < 3 && activeShifts.some(s => !selectedIds.has(s.shift_id));

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-extrabold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
            Shift Assignment ({assignments.length}/3)
          </span>
          <span className="px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/40 text-[10px] font-bold">
            Up to 3 Shifts
          </span>
        </div>
        <button
          type="button"
          onClick={handleAddShift}
          disabled={disabled || !canAddMore}
          style={
            disabled || !canAddMore
              ? { backgroundColor: '#F1F5F9', color: '#94A3B8', border: '1px solid #E2E8F0', cursor: 'not-allowed' }
              : { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #DC2626', cursor: 'pointer' }
          }
          className="px-3 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition shadow-2xs hover:opacity-95"
          title={assignments.length >= 3 ? 'Maximum 3 shifts per employee allowed' : 'Add another shift'}
        >
          <i className="fa-solid fa-plus text-[9px]"></i>
          <span>Add Shift</span>
        </button>
      </div>

      <div className="space-y-2">
        {assignments.map((item, idx) => {
          const shiftObj = allShiftsMap.get(item.shiftId);

          return (
            <div
              key={`${item.shiftId}-${idx}`}
              className={`p-2.5 rounded-xl border transition ${
                item.isPrimary
                  ? 'bg-red-50/60 dark:bg-red-950/20 border-red-200 dark:border-red-800/50'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-white/10'
              }`}
            >
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-red-200/80 dark:border-white/10 text-[10px] font-mono font-bold text-red-700 dark:text-red-300 shrink-0">
                  #{idx + 1}
                </span>

                <div className="relative flex-1 min-w-[180px]">
                  <select
                    value={item.shiftId}
                    disabled={disabled}
                    onChange={(e) => handleChangeShiftId(idx, e.target.value)}
                    className="w-full appearance-none pl-2.5 pr-7 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500 cursor-pointer"
                  >
                    {shiftObj && !shiftObj.is_active && (
                      <option value={shiftObj.shift_id}>
                        {shiftObj.name} ({shiftObj.start_time} - {shiftObj.end_time}) [Inactive]
                      </option>
                    )}
                    {activeShifts.map(s => {
                      const usedElsewhere = assignments.some((a, i) => i !== idx && a.shiftId === s.shift_id);
                      return (
                        <option key={s.shift_id} value={s.shift_id} disabled={usedElsewhere}>
                          {s.name} ({formatTime12h(s.start_time)} – {formatTime12h(s.end_time)}){isSpecialShiftObj(s) ? ' ★ Special Shift' : ''}{usedElsewhere ? ' (Assigned)' : ''}
                        </option>
                      );
                    })}
                  </select>
                  <i className="fa-solid fa-chevron-down absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[9px] pointer-events-none"></i>
                </div>

                {shiftObj && isSpecialShiftObj(shiftObj) && <SpecialShiftTag size="xs" />}

                {item.isPrimary ? (
                  <span
                    style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                    className="px-2.5 py-0.5 rounded-md text-[10px] font-bold shrink-0"
                  >
                    Primary
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSetPrimary(idx)}
                    disabled={disabled}
                    style={{ backgroundColor: '#FFFFFF', color: '#475569', border: '1px solid #E2E8F0' }}
                    className="px-2.5 py-0.5 rounded-md hover:bg-red-50 text-[10px] font-semibold cursor-pointer shrink-0"
                  >
                    Set Primary
                  </button>
                )}

                {assignments.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveShift(idx)}
                    disabled={disabled}
                    className="w-6 h-6 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center transition cursor-pointer shrink-0"
                    title="Remove shift"
                  >
                    <i className="fa-solid fa-trash-can text-[11px]"></i>
                  </button>
                )}
              </div>

              {/* Shift meta */}
              {!compact && shiftObj && (
                <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-white/5 flex items-center justify-end">
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    Grace: {shiftObj.grace_minutes ?? 5}m &bull; {shiftObj.required_hours || 9}h
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {assignments.length >= 3 && (
        <p className="text-[10.5px] text-amber-700 dark:text-amber-300 font-medium flex items-center gap-1.5">
          <i className="fa-solid fa-circle-info text-[10px]"></i>
          Maximum limit of 3 shifts reached for this employee.
        </p>
      )}
    </div>
  );
}
