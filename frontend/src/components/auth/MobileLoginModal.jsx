// Employee Switch Modal matching dashboard-v1.html lines 3387-3440

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useAuth } from '../../context/AuthContext';
import { useOrgStore } from '../../context/OrgStoreContext';

export default function MobileLoginModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { provisionedUsers, setCurrentUser } = useAuth();
  const { allRosterEmployees, switchView } = useOrgStore();

  const [selectedPunch, setSelectedPunch] = useState('');

  if (activeModal?.id !== 'employeeLoginModal' && activeModal?.id !== 'mobileLoginModal') return null;

  const handleSwitch = () => {
    if (!selectedPunch) {
      toast('Please choose an employee account.', 'error');
      return;
    }

    const matchedUser = provisionedUsers.find(u => String(u.punch) === selectedPunch || String(u.phone) === selectedPunch);
    const matchedRoster = allRosterEmployees.find(e => String(e.punc) === selectedPunch || e.name === selectedPunch);

    const newUser = matchedUser || {
      id: 'EMP-' + (matchedRoster?.punc || Date.now()),
      empKey: matchedRoster?.empKey || ('punc_' + matchedRoster?.punc),
      name: matchedRoster?.name || 'Staff Member',
      phone: matchedRoster?.phone || '',
      role: 'Employee',
      punch: matchedRoster?.punc || '',
      dept: matchedRoster?._deptName || 'General',
      desig: matchedRoster?.desig || 'Staff',
      loc: matchedRoster?.loc || 'HQ'
    };

    setCurrentUser(newUser);
    toast(`Switched active account to ${newUser.name}`, 'success');
    switchView('employee-portal');
    closeModal();
  };

  return (
    <div
      id="modal-mobile-login"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4"
    >
      <div className="relative w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center text-xs">
              <i className="fa-solid fa-users"></i>
            </div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Switch Staff Account
            </h3>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-7 h-7 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center text-slate-400"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="text-slate-600 dark:text-slate-400 font-semibold block mb-1">Select Employee Account</label>
            <select
              value={selectedPunch}
              onChange={(e) => setSelectedPunch(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="">-- Choose Staff Account --</option>
              {allRosterEmployees.slice(0, 100).map((e, idx) => (
                <option key={idx} value={String(e.punc || e.name)}>
                  #{e.punc || e.sl || '—'} &bull; {e.name} ({e.desig || 'Staff'})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-white/10">
          <button
            type="button"
            onClick={closeModal}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSwitch}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
          >
            Switch Account
          </button>
        </div>
      </div>
    </div>
  );
}
