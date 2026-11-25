// Command Palette (Ctrl/Cmd + K) matching dashboard-v1.html lines 1987-2014

import React, { useState, useEffect, useMemo } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';

export default function CommandPalette() {
  const { activeModal, closeModal, openModal } = useModal();
  const { switchView, allRosterEmployees } = useOrgStore();
  const [query, setQuery] = useState('');

  const isOpen = activeModal?.id === 'cmdPalette';

  // Keyboard shortcut listener to close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeModal]);

  if (!isOpen) return null;

  const actions = [
    { label: 'Day wise Register', sub: 'Multi-facility roll call', icon: 'fa-calendar-day', run: () => switchView('executive-muster') },
    { label: 'CEO Executive Cockpit', sub: 'High-level bento dashboard', icon: 'fa-crown', run: () => switchView('ceo-bento') },
    { label: 'Department Month Matrix', sub: 'Full 31-day attendance grid', icon: 'fa-table-list', run: () => switchView('muster-matrix') },
    { label: 'Setup · Employee Master', sub: 'Staff roster & punch IDs', icon: 'fa-users', run: () => switchView('admin-panel', 'master') },
    { label: 'Setup · Data Ingestion', sub: 'Import biometric sheets (.xlsx/.pdf)', icon: 'fa-file-import', run: () => switchView('admin-panel', 'ingest') },
    { label: 'Setup · Rules Engine', sub: 'Grace periods & late penalties', icon: 'fa-sliders', run: () => switchView('admin-panel', 'rules') },
    { label: 'Setup · Governance & RBAC', sub: 'Role permissions matrix', icon: 'fa-shield-halved', run: () => switchView('admin-panel', 'access') },
    { label: 'Employee Self-Service (ESS)', sub: 'Personal punch report & payslips', icon: 'fa-mobile-screen-button', run: () => switchView('employee-portal') }
  ];

  const filtered = actions.filter(a =>
    a.label.toLowerCase().includes(query.toLowerCase()) ||
    a.sub.toLowerCase().includes(query.toLowerCase())
  );

  // Search real roster employees when query has text
  const filteredEmployees = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !Array.isArray(allRosterEmployees)) return [];
    return allRosterEmployees.filter(emp =>
      (emp.name && emp.name.toLowerCase().includes(q)) ||
      (emp.punc && String(emp.punc).includes(q)) ||
      (emp.desig && emp.desig.toLowerCase().includes(q)) ||
      (emp.loc && emp.loc.toLowerCase().includes(q)) ||
      (emp._deptName && emp._deptName.toLowerCase().includes(q))
    ).slice(0, 8);
  }, [query, allRosterEmployees]);

  const handleSelect = (action) => {
    action.run();
    closeModal();
  };

  const handleSelectEmployee = (emp) => {
    closeModal();
    openModal('staffOverrideEditModal', { employee: emp });
  };

  return (
    <div
      id="cmdPalette"
      onClick={closeModal}
      className="fixed inset-0 z-[60] flex items-start justify-center bg-slate-950/60 backdrop-blur-sm p-4 pt-[12vh]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden flex flex-col animate-popover"
      >
        {/* Header with Search Input & Clickable Close Button */}
        <div className="flex items-center px-4 py-3 border-b border-slate-100 dark:border-white/10 gap-2.5">
          <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs"></i>
          <input
            type="text"
            placeholder="Type a command or view name..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full bg-transparent text-sm font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            autoFocus
          />
          <button
            type="button"
            id="btn-cmd-palette-close-top"
            onClick={closeModal}
            className="w-6 h-6 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white transition cursor-pointer text-xs"
            title="Exit (Esc)"
            aria-label="Exit Command Palette"
          >
            ✕
          </button>
        </div>

        {/* Action List / Commands */}
        <div className="max-h-80 overflow-y-auto p-2 space-y-1 custom-scrollbar">
          {filtered.length > 0 && (
            <div className="px-2.5 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              Navigation & Actions
            </div>
          )}
          {filtered.map((action, idx) => (
            <div
              key={idx}
              onClick={() => handleSelect(action)}
              className="flex items-center justify-between p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer transition text-xs group"
            >
              <div className="flex items-center gap-3">
                <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center text-xs group-hover:bg-indigo-600 group-hover:text-white transition">
                  <i className={`fa-solid ${action.icon}`}></i>
                </div>
                <div>
                  <strong className="text-slate-800 dark:text-slate-200 block">{action.label}</strong>
                  <span className="text-[11px] text-slate-400">{action.sub}</span>
                </div>
              </div>
              <i className="fa-solid fa-arrow-right text-[10px] text-slate-400 group-hover:text-indigo-600 transition"></i>
            </div>
          ))}

          {/* Real Employee Results when Searching */}
          {filteredEmployees.length > 0 && (
            <>
              <div className="px-2.5 pt-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-t border-slate-100 dark:border-white/5 mt-1">
                Employees ({filteredEmployees.length})
              </div>
              {filteredEmployees.map((emp, idx) => (
                <div
                  key={emp.empKey || emp.punc || idx}
                  onClick={() => handleSelectEmployee(emp)}
                  className="flex items-center justify-between p-2.5 rounded-xl hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 cursor-pointer transition text-xs group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-xs font-mono font-bold group-hover:bg-indigo-600 group-hover:text-white transition">
                      #{emp.punc || emp.sl || idx + 1}
                    </div>
                    <div>
                      <strong className="text-slate-800 dark:text-slate-200 block">{emp.name}</strong>
                      <span className="text-[11px] text-slate-400">
                        {emp.desig || 'Staff'} • {emp.loc || 'HQ'} • {emp._deptName || emp.dept || 'Staff'}
                      </span>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 group-hover:underline">
                    Edit Profile →
                  </span>
                </div>
              ))}
            </>
          )}

          {filtered.length === 0 && filteredEmployees.length === 0 && (
            <div className="p-4 text-center text-xs text-slate-400">No matching commands or employees found.</div>
          )}
        </div>

        {/* Dedicated Exit Option Under the Chart / List */}
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/40 border-t border-slate-100 dark:border-white/10 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-slate-400 text-[11px]">
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 font-mono text-[10px]">Esc</kbd>
              <span>to Exit</span>
            </span>
          </div>
          <button
            type="button"
            id="btn-cmd-palette-exit"
            onClick={closeModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-200/80 hover:bg-rose-50 hover:text-rose-600 dark:bg-white/10 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 border border-slate-300/80 dark:border-white/10 text-xs font-bold text-slate-700 dark:text-slate-200 transition-all duration-200 cursor-pointer shadow-2xs active:scale-95"
            title="Exit (Close Command Palette)"
          >
            <i className="fa-solid fa-arrow-left-from-bracket text-[11px]"></i>
            <span>Exit</span>
          </button>
        </div>
      </div>
    </div>
  );
}
