// Command Palette (Ctrl/Cmd + K) matching dashboard-v1.html lines 1987-2014

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';

export default function CommandPalette() {
  const { activeModal, closeModal } = useModal();
  const { switchView } = useOrgStore();
  const [query, setQuery] = useState('');

  if (activeModal?.id !== 'cmdPalette') return null;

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

  const handleSelect = (action) => {
    action.run();
    closeModal();
  };

  return (
    <div
      id="cmdPalette"
      className="fixed inset-0 z-[60] flex items-start justify-center bg-slate-950/60 backdrop-blur-sm p-4 pt-[12vh]"
    >
      <div className="relative w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden flex flex-col animate-popover">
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
          <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-400">
            Esc
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1 custom-scrollbar">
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
          {filtered.length === 0 && (
            <div className="p-4 text-center text-xs text-slate-400">No matching commands found.</div>
          )}
        </div>
      </div>
    </div>
  );
}
