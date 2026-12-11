import React from 'react';

/**
 * Compact Green/Red Yes/No segmented toggle for Employee Master modals.
 * Selected "Yes" renders green; selected "No" renders red.
 */
export default function YesNoPill({ value, onChange, disabled = false }) {
  const isYes = Boolean(value);

  return (
    <div
      className="inline-flex items-center gap-0.5 rounded-md p-0.5 border border-slate-200 bg-slate-100 shrink-0"
      role="group"
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={isYes}
        onClick={() => onChange(true)}
        style={
          isYes
            ? {
                backgroundColor: '#16A34A',
                color: '#FFFFFF',
                border: '1px solid #15803D',
                boxShadow: '0 1px 2px rgba(22, 163, 74, 0.25)',
                opacity: disabled ? 0.65 : 1,
                cursor: disabled ? 'not-allowed' : 'pointer'
              }
            : {
                backgroundColor: 'transparent',
                color: '#64748B',
                border: '1px solid transparent',
                opacity: disabled ? 0.65 : 1,
                cursor: disabled ? 'not-allowed' : 'pointer'
              }
        }
        className="px-2 py-0.5 text-[10.5px] font-bold rounded transition"
      >
        Yes
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={!isYes}
        onClick={() => onChange(false)}
        style={
          !isYes
            ? {
                backgroundColor: '#DC2626',
                color: '#FFFFFF',
                border: '1px solid #B91C1C',
                boxShadow: '0 1px 2px rgba(220, 38, 38, 0.25)',
                opacity: disabled ? 0.65 : 1,
                cursor: disabled ? 'not-allowed' : 'pointer'
              }
            : {
                backgroundColor: 'transparent',
                color: '#64748B',
                border: '1px solid transparent',
                opacity: disabled ? 0.65 : 1,
                cursor: disabled ? 'not-allowed' : 'pointer'
              }
        }
        className="px-2 py-0.5 text-[10.5px] font-bold rounded transition"
      >
        No
      </button>
    </div>
  );
}
