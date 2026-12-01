// Mandatory First-Login Password Change Modal
// Enforces mandatory credential rotation when must_change_password = true

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useAuth } from '../../context/AuthContext';

export default function MandatoryPasswordChangeModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { isAuth, currentUser, mustChangePassword, changeUserPassword, logout } = useAuth();

  const isExplicitlyOpen = activeModal?.id === 'mandatoryPasswordChangeModal';
  const isEnforced = Boolean(isAuth && mustChangePassword);

  const isOpen = isExplicitlyOpen || isEnforced;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');

    if (!newPassword || newPassword.length < 6) {
      setErrorMessage('New password must be at least 6 characters long.');
      toast('New password must be at least 6 characters long.', 'error');
      return;
    }

    const cleanPhone = String(currentUser?.phone || '').replace(/\D/g, '');
    if (cleanPhone && newPassword.replace(/\D/g, '') === cleanPhone) {
      setErrorMessage('New password cannot be your registered mobile number.');
      toast('New password cannot be your registered mobile number.', 'error');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      toast('Passwords do not match.', 'error');
      return;
    }

    if (!isEnforced && newPassword === currentPassword) {
      setErrorMessage('New password must be different from your current password.');
      toast('New password must be different from current password.', 'error');
      return;
    }

    setIsSubmitting(true);

    try {
      const result = await changeUserPassword(currentPassword, newPassword);

      if (!result.success) {
        setErrorMessage(result.message || 'Password update failed.');
        toast(result.message || 'Password update failed.', 'error');
      } else {
        toast('Password updated successfully! Welcome to your dashboard.', 'success');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        if (isExplicitlyOpen) {
          closeModal();
        }
      }
    } catch (err) {
      setErrorMessage(err.message || 'Network error occurred during password update.');
      toast('Network error during password update.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      id="mandatoryPasswordChangeModal"
      className="fixed inset-0 z-[999999] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md select-none"
    >
      <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl overflow-hidden p-6 space-y-4 animate-popover">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/40 text-red-600 flex items-center justify-center text-lg font-bold shrink-0">
            <i className="fa-solid fa-key"></i>
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {isEnforced ? 'Mandatory Security Requirement: Set Password' : 'Change Account Password'}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isEnforced
                ? `Welcome, ${currentUser?.name || 'Staff Member'}! Please set a secure password to unlock your account.`
                : 'Choose a strong password with at least 6 characters.'}
            </p>
          </div>
        </div>

        {errorMessage && (
          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
            <i className="fa-solid fa-circle-exclamation text-xs"></i>
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          {!isEnforced && (
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                disabled={isSubmitting}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-red-200/80 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500/20"
              />
            </div>
          )}

          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block font-bold text-slate-700 dark:text-slate-300">
                New Password (min 6 characters)
              </label>
              <span className="text-[10px] text-slate-400 font-mono">Min 6 chars</span>
            </div>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Enter new secure password"
              disabled={isSubmitting}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
              Confirm New Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-type new password"
              disabled={isSubmitting}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <div className="pt-2 flex items-center gap-2.5">
            {isEnforced ? (
              <button
                type="button"
                onClick={logout}
                disabled={isSubmitting}
                style={{
                  backgroundColor: '#F8FAFC',
                  color: '#475569',
                  border: '1px solid #E2E8F0'
                }}
                className="px-4 py-2.5 rounded-xl font-bold text-xs transition cursor-pointer hover:bg-slate-100"
              >
                Logout
              </button>
            ) : (
              <button
                type="button"
                onClick={closeModal}
                disabled={isSubmitting}
                style={{
                  backgroundColor: '#F8FAFC',
                  color: '#475569',
                  border: '1px solid #E2E8F0'
                }}
                className="flex-1 py-2.5 rounded-xl font-bold text-xs transition cursor-pointer hover:bg-slate-100"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              id="btn-mandatory-save-password"
              disabled={isSubmitting}
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 8px 18px -4px rgba(220, 38, 38, 0.38)'
              }}
              className={`flex-1 py-2.5 px-4 rounded-xl font-extrabold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 hover:opacity-95 active:scale-95 ${
                isSubmitting ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              {isSubmitting ? (
                <>
                  <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                  <span>Updating Password…</span>
                </>
              ) : (
                <>
                  <i className="fa-solid fa-check text-xs"></i>
                  <span>Save / Update Password</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
