import React from 'react';

/**
 * Compact Green/Red segmented toggle for Employee Master modals & active/inactive controls.
 * Selected "Yes"/"ON" renders green; selected "No"/"OFF" renders red.
 */
export default function YesNoPill({
  value,
  onChange,
  disabled = false,
  yesLabel = 'Yes',
  noLabel = 'No',
  title
}) {
  const isYes = Boolean(value);

  return (
    <div
      className="inline-flex items-center gap-0.5 rounded-md p-0.5 border border-slate-200 bg-slate-100 shrink-0"
      role="group"
      title={title}
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={isYes}
        onClick={() => {
          if (!isYes) onChange(true);
        }}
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
                color: '#475569',
                border: '1px solid transparent',
                opacity: disabled ? 0.65 : 1,
                cursor: disabled ? 'not-allowed' : 'pointer'
              }
        }
        className="px-2 py-0.5 text-[10.5px] font-bold rounded transition whitespace-nowrap"
      >
        {yesLabel}
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={!isYes}
        onClick={() => {
          if (isYes) onChange(false);
        }}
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
                color: '#475569',
                border: '1px solid transparent',
                opacity: disabled ? 0.65 : 1,
                cursor: disabled ? 'not-allowed' : 'pointer'
              }
        }
        className="px-2 py-0.5 text-[10.5px] font-bold rounded transition whitespace-nowrap"
      >
        {noLabel}
      </button>
    </div>
  );
}
