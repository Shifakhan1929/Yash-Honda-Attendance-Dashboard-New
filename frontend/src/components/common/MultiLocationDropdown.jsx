import React, { useState, useRef, useEffect } from 'react';

export default function MultiLocationDropdown({
  options = [],
  value = '',
  onChange,
  placeholder = 'Select location(s)',
  emptyText = 'No locations defined'
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  const selectedList = String(value || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const toggleLocation = (locName) => {
    const exists = selectedList.some(s => s.toLowerCase() === locName.toLowerCase());
    let next;
    if (exists) {
      next = selectedList.filter(s => s.toLowerCase() !== locName.toLowerCase());
    } else {
      next = [...selectedList, locName];
    }
    onChange(next.join(', '));
  };

  const displayLabel = selectedList.length === 0
    ? (options.length === 0 ? emptyText : placeholder)
    : selectedList.join(', ');

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        onClick={() => setOpen(prev => !prev)}
        className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-xs font-medium text-slate-900 focus:outline-none focus:border-red-500 flex items-center justify-between gap-1.5 cursor-pointer text-left"
        style={{ minHeight: '28px' }}
        title={displayLabel}
      >
        <span className={`truncate ${selectedList.length === 0 ? 'text-slate-400' : 'text-slate-900'}`}>
          {displayLabel}
        </span>
        <i className={`fa-solid fa-chevron-${open ? 'up' : 'down'} text-[9px] text-slate-400 shrink-0`}></i>
      </button>

      {open && (
        <div
          className="absolute left-0 right-0 mt-1 bg-white border border-red-200 rounded-lg shadow-lg z-50 max-h-44 overflow-y-auto py-1"
          style={{ minWidth: '170px' }}
        >
          {options.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-slate-500">
              {emptyText}
            </div>
          ) : (
            options.map((loc) => {
              const checked = selectedList.some(s => s.toLowerCase() === loc.toLowerCase());
              return (
                <label
                  key={loc}
                  className="flex items-center gap-2 px-2.5 py-1.5 hover:bg-red-50/70 cursor-pointer text-xs text-slate-800 select-none"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleLocation(loc)}
                    className="w-3.5 h-3.5 rounded accent-red-600 cursor-pointer shrink-0"
                  />
                  <span className={`truncate ${checked ? 'font-bold text-red-700' : 'font-medium'}`}>
                    {loc}
                  </span>
                </label>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
