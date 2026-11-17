// Mandatory First-Login Password Change Modal matching dashboard-v1.html lines 20025-20110

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useAuth } from '../../context/AuthContext';

export default function MandatoryPasswordChangeModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { currentUser, setCurrentUser, setProvisionedUsers } = useAuth();
  const isOpen = activeModal?.id === 'mandatoryPasswordChangeModal';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!newPassword || newPassword.length < 6) {
      toast('Password must be at least 6 characters long', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast('Passwords do not match', 'error');
      return;
    }

    if (currentUser) {
      const updated = { ...currentUser, password: newPassword, mustChangePassword: false };
      setCurrentUser(updated);
      if (setProvisionedUsers) {
        setProvisionedUsers(prev => prev.map(u => u.phone === updated.phone ? updated : u));
      }
    }

    toast('Password successfully updated!', 'success');
    closeModal();
  };

  return (
    <div id="mandatoryPasswordChangeModal" className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md">
      <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-white/10 shadow-2xl overflow-hidden p-6 space-y-4 animate-popover">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center text-lg font-bold">
            <i className="fa-solid fa-key"></i>
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Security Requirement: Set New Password</h3>
            <p className="text-[11px] text-slate-400">Please choose a secure personal password for your account</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">New Password (min 6 characters)</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Confirm New Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-900 font-bold text-xs shadow-md transition cursor-pointer mt-2"
          >
            Update Password &amp; Continue
          </button>
        </form>
      </div>
    </div>
  );
}
