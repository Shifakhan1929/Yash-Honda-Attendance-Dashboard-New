// Keyboard Shortcuts Cheat Sheet Modal matching dashboard-v1.html lines 2015-2070

import React from 'react';
import { useModal } from '../../context/ModalContext';

export default function ShortcutsModal() {
  const { activeModal, closeModal } = useModal();

  if (activeModal?.id !== 'shortcutsModal') return null;

  const shortcuts = [
    { key: 'Ctrl / ⌘ + K', desc: 'Open Command Palette' },
    { key: '/ or F', desc: 'Quick Staff Finder in Attendance Matrix' },
    { key: 'T', desc: 'Jump to Today in Active Register' },
    { key: '?', desc: 'Open this Keyboard Shortcuts Cheat Sheet' },
    { key: '1', desc: 'Switch to Day-Wise Register' },
    { key: '2', desc: 'Switch to CEO Executive View' },
    { key: '3', desc: 'Switch to Department Month Matrix' },
    { key: '4', desc: 'Switch to Punches (IN / OUT Logs)' },
    { key: '5', desc: 'Switch to Enterprise Setup & Admin' },
    { key: 'Esc', desc: 'Close any active modal or popover' }
  ];

  return (
    <div
      id="shortcutsModal"
      style={{ zIndex: 9999 }}
      className="fixed inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
    >
      <div style={{ maxHeight: '90dvh' }} className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 p-6 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/5 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 flex items-center justify-center font-bold text-xs">
              <i className="fa-solid fa-keyboard"></i>
            </div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Keyboard Shortcuts
            </h3>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-7 h-7 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-white transition"
          >
            ✕
          </button>
        </div>

        <div className="space-y-2 text-xs">
          {shortcuts.map((s, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between py-1.5 border-b border-slate-50 dark:border-white/[0.02]"
            >
              <span className="text-slate-600 dark:text-slate-400">{s.desc}</span>
              <kbd className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-white/10 font-mono text-[10.5px] font-bold text-slate-800 dark:text-slate-200 shadow-2xs">
                {s.key}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
