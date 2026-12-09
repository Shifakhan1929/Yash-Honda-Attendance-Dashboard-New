import React from 'react';

/**
 * Consistent visual tag indicating a Special Shift (any shift duration != 9 hours).
 * Uses inline color styles in addition to Tailwind classes so it renders reliably
 * inside portals, precompiled tables, and dark/colored hero banners.
 */
export default function SpecialShiftTag({
  size = 'sm',
  variant = 'light',
  compact = false,
  className = '',
  title = 'Shifts other than 9 hours are marked as Special Shift'
}) {
  const isHero = variant === 'hero';
  const style = isHero
    ? {
        backgroundColor: 'rgba(251, 191, 36, 0.92)',
        color: '#451A03',
        border: '1px solid rgba(254, 243, 199, 0.85)'
      }
    : {
        backgroundColor: '#FFFBEB',
        color: '#92400E',
        border: '1px solid #FCD34D'
      };

  const sizeClass = size === 'xs'
    ? 'px-1.5 py-0.2 text-[8.5px] gap-1'
    : 'px-2 py-0.5 text-[10px] gap-1';

  return (
    <span
      title={title}
      style={style}
      className={`inline-flex items-center rounded-md font-sans font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 ${sizeClass} ${className}`}
    >
      <i
        className="fa-solid fa-star text-[8px]"
        style={{ color: isHero ? '#78350F' : '#D97706' }}
        aria-hidden="true"
      ></i>
      <span>{compact ? 'Special' : 'Special Shift'}</span>
    </span>
  );
}
