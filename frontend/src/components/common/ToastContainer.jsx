// Fixed floating toast notification host

import React from 'react';
import { useModal } from '../../context/ModalContext';

export default function ToastContainer() {
  const { toasts } = useModal();

  if (!toasts || toasts.length === 0) return null;

  return (
    <div
      id="toast-host"
      className="fixed bottom-5 right-5 z-[150] space-y-2 pointer-events-none"
    >
      {toasts.map(t => {
        let icon = 'fa-circle-info text-indigo-400';
        let border = 'border-slate-800 bg-slate-900/95 text-white';
        if (t.type === 'success') {
          icon = 'fa-circle-check text-emerald-400';
          border = 'border-emerald-800/80 bg-emerald-950/95 text-emerald-100';
        } else if (t.type === 'error') {
          icon = 'fa-triangle-exclamation text-rose-400';
          border = 'border-rose-800/80 bg-rose-950/95 text-rose-100';
        }

        return (
          <div
            key={t.id}
            className={`pointer-events-auto px-4 py-3 rounded-2xl shadow-2xl border backdrop-blur-xl flex items-center gap-3 max-w-md animate-popover transition-all text-xs font-semibold ${border}`}
          >
            <i className={`fa-solid ${icon} text-sm shrink-0`}></i>
            <span className="flex-1 leading-snug">{t.message}</span>
          </div>
        );
      })}
    </div>
  );
}
