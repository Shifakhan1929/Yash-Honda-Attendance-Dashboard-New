// Drilldown Inspection Modal matching dashboard-v1.html lines 4194-4264
// Intelligently supports passed employees or dynamic status derivation from OrgStore

import React, { useState, useMemo } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';

export default function DrilldownModal() {
  const { activeModal, closeModal, openModal } = useModal();
  const { allRosterEmployees, currentActiveDay } = useOrgStore();
  const [filterText, setFilterText] = useState('');

  if (activeModal?.id !== 'drilldownModal') return null;

  const payload = activeModal.payload || {};
  const { title = 'Staff Drilldown', subtitle, status, label } = payload;

  // Derive employees if passed explicitly or compute from currentActiveDay status
  const employees = useMemo(() => {
    if (Array.isArray(payload.employees) && payload.employees.length > 0) {
      return payload.employees;
    }

    if (!status || status === 'ALL') {
      return allRosterEmployees;
    }

    const d = String(currentActiveDay);
    return allRosterEmployees.filter(emp => {
      const code = (emp.days && emp.days[d]) ? String(emp.days[d]).toUpperCase().trim() : '';

      switch (status) {
        case 'PRESENT':
          return code === 'P' || code.startsWith('LT') || code.startsWith('EG') || code === 'NJ' || code === 'FLEX';
        case 'LATE':
          return code.startsWith('LT') || (emp.late && emp.late > 0);
        case 'ABSENT':
          return code === 'A' || code === 'LOP' || (emp.ab && emp.ab > 0);
        case 'MISSING':
          return code === 'MP' || (emp.missing && emp.missing > 0);
        case 'EARLY':
          return code.startsWith('EG') || (emp.se && emp.se > 0);
        case 'NEWLY':
          return Boolean(emp.newJoiner);
        case 'OT':
          return (emp.ot && emp.ot > 0) || (emp.otMin && emp.otMin > 0);
        case 'TERMINATED':
          return Boolean(emp.terminated);
        default:
          return true;
      }
    });
  }, [payload.employees, status, allRosterEmployees, currentActiveDay]);

  const displayTitle = title || (label ? `${label} (${employees.length})` : 'Staff Drilldown');
  const displaySubtitle = subtitle || (status ? `Day ${currentActiveDay} • ${employees.length} staff records` : `${employees.length} staff records`);

  const filtered = employees.filter(e => {
    if (!filterText) return true;
    const t = filterText.toLowerCase();
    return (
      (e.name && e.name.toLowerCase().includes(t)) ||
      (e.punc && String(e.punc).includes(t)) ||
      (e.desig && e.desig.toLowerCase().includes(t)) ||
      (e.loc && e.loc.toLowerCase().includes(t))
    );
  });

  return (
    <div
      id="drilldown-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">
              {displayTitle}
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">{displaySubtitle}</p>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-7 h-7 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-white transition"
          >
            ✕
          </button>
        </div>

        {/* Search */}
        <div className="px-5 py-2.5 bg-slate-50 dark:bg-white/[0.02] border-b border-slate-100 dark:border-white/10">
          <input
            type="text"
            placeholder="Filter list..."
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
          />
        </div>

        {/* List */}
        <div className="p-3 overflow-y-auto custom-scrollbar space-y-1.5 flex-1">
          {filtered.map((emp, idx) => (
            <div
              key={idx}
              onClick={() => {
                closeModal();
                openModal('staffOverrideEditModal', { employee: emp });
              }}
              className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50/70 dark:bg-white/[0.02] hover:bg-indigo-50/60 dark:hover:bg-indigo-950/30 transition cursor-pointer text-xs"
            >
              <div className="flex items-center gap-3">
                <span className="w-8 text-center font-mono font-bold text-slate-400">
                  #{emp.punc || emp.sl || idx + 1}
                </span>
                <div>
                  <strong className="text-slate-900 dark:text-white block">{emp.name}</strong>
                  <span className="text-[10.5px] text-slate-500">{emp.desig || 'Staff'} &bull; {emp.loc || 'HQ'}</span>
                </div>
              </div>
              <div className="text-right flex items-center gap-1.5">
                {emp._incidentCount !== undefined && (
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700/50">
                    {emp._incidentCount} MTD
                  </span>
                )}
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300">
                  {emp._deptName || emp.dept || 'Staff'}
                </span>
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-400">No staff found.</div>
          )}
        </div>
      </div>
    </div>
  );
}
