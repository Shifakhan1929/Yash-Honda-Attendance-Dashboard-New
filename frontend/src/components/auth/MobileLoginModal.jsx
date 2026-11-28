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
      style={{ zIndex: 9999 }}
      className="fixed inset-0 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4"
    >
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #FECACA',
          borderTop: '4px solid #DC2626'
        }}
        className="relative w-full max-w-sm rounded-3xl shadow-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-red-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF'
              }}
              className="w-8 h-8 rounded-xl flex items-center justify-center text-xs shadow-sm"
            >
              <i className="fa-solid fa-users"></i>
            </div>
            <h3 className="text-sm font-extrabold text-slate-900">
              Switch Staff Account
            </h3>
          </div>
          <button
            type="button"
            onClick={closeModal}
            style={{
              backgroundColor: '#FEF2F2',
              color: '#DC2626',
              border: '1px solid #FECACA'
            }}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer hover:opacity-80"
            title="Close"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="text-slate-700 font-bold block mb-1.5">Select Employee Account</label>
            <select
              value={selectedPunch}
              onChange={(e) => setSelectedPunch(e.target.value)}
              className="w-full bg-slate-50 border border-red-200 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500/30"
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

        <div className="flex justify-end gap-2.5 pt-3 border-t border-red-100">
          <button
            type="button"
            onClick={closeModal}
            style={{
              backgroundColor: '#FFFFFF',
              color: '#475569',
              border: '1px solid #CBD5E1'
            }}
            className="px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSwitch}
            style={{
              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
              color: '#FFFFFF',
              boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
            }}
            className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer hover:opacity-95 transition"
          >
            Switch Account
          </button>
        </div>
      </div>
    </div>
  );
}
