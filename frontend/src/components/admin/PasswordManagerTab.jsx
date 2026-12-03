// Dedicated Setup Sub-tab: Password Manager
// Allows logged-in users to update their own password cleanly.

import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';

export default function PasswordManagerTab() {
  const { currentUser, changeUserPassword } = useAuth();
  const { toast } = useModal();

  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);

  const hasMinLen = newPass.length >= 6;
  const hasLetter = /[a-zA-Z]/.test(newPass);
  const hasDigit = /\d/.test(newPass);
  const matches = newPass.length > 0 && newPass === confirmPass;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!currentPass) {
      toast('Please enter your current password.', 'error');
      return;
    }
    if (!hasMinLen) {
      toast('New password must be at least 6 characters.', 'error');
      return;
    }
    if (!matches) {
      toast('New password and confirmation do not match.', 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await changeUserPassword(currentPass, newPass);
      if (res && res.ok) {
        toast(res.message || 'Password updated successfully.', 'success');
        setCurrentPass('');
        setNewPass('');
        setConfirmPass('');
      } else {
        toast(res?.error || 'Failed to update password.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error updating password.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div id="subtab-password-manager" className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6">
      <div className="max-w-2xl mx-auto space-y-5">
        <div
          className="bg-white rounded-2xl p-5 shadow-xs flex items-center gap-3.5"
          style={{ border: '1.5px solid #FECACA', borderTop: '4px solid #DC2626' }}
        >
          <div
            className="w-11 h-11 rounded-2xl flex items-center justify-center text-lg shrink-0"
            style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF' }}
          >
            <i className="fa-solid fa-key"></i>
          </div>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Password Manager</h2>
            <p className="text-xs text-slate-500">
              Update login password for {currentUser?.name || 'your account'} ({currentUser?.phone || ''})
            </p>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl p-5 shadow-xs space-y-4"
          style={{ border: '1.5px solid #FECACA' }}
        >
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Current Password</label>
            <div className="relative">
              <input
                type={showCurrent ? 'text' : 'password'}
                value={currentPass}
                onChange={(e) => setCurrentPass(e.target.value)}
                placeholder="Enter current password"
                className="w-full px-3 py-2 pr-10 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                onClick={() => setShowCurrent(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Toggle current password visibility"
              >
                <i className={`fa-solid ${showCurrent ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">New Password</label>
            <div className="relative">
              <input
                type={showNew ? 'text' : 'password'}
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="Enter new password"
                className="w-full px-3 py-2 pr-10 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                onClick={() => setShowNew(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Toggle new password visibility"
              >
                <i className={`fa-solid ${showNew ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Confirm New Password</label>
            <input
              type={showNew ? 'text' : 'password'}
              value={confirmPass}
              onChange={(e) => setConfirmPass(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full px-3 py-2 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
            <span className={`px-2.5 py-1.5 rounded-lg border font-semibold ${hasMinLen ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
              6+ chars
            </span>
            <span className={`px-2.5 py-1.5 rounded-lg border font-semibold ${hasLetter ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
              Letter
            </span>
            <span className={`px-2.5 py-1.5 rounded-lg border font-semibold ${hasDigit ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
              Number
            </span>
            <span className={`px-2.5 py-1.5 rounded-lg border font-semibold ${matches ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
              Matches
            </span>
          </div>

          <div className="flex justify-end pt-2 border-t border-red-100">
            <button
              type="submit"
              disabled={saving}
              style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
              className="px-5 py-2.5 rounded-xl text-xs font-extrabold hover:opacity-95 transition cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
