// Prismatic Individual Employee Master Edit Modal matching dashboard-v1.html lines 4376-4880

import React, { useState, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { getEmployeeKey } from '../../utils/dateHelpers';

export default function StaffOverrideEditModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { updateEmployeeMaster } = useOrgStore();

  const emp = activeModal?.payload?.employee;

  const [form, setForm] = useState({
    name: '',
    phone: '',
    desig: '',
    loc: '',
    shift: '',
    salary: 0,
    doj: '',
    emePerson: '',
    emeContact: ''
  });

  useEffect(() => {
    if (emp) {
      setForm({
        name: emp.name || '',
        phone: emp.phone || '',
        desig: emp.desig || '',
        loc: emp.loc || 'ALL',
        shift: emp.shift || '09:30 TO 18:30',
        salary: emp.salary || 24000,
        doj: emp.doj || '',
        emePerson: emp.emePerson || '',
        emeContact: emp.emeContact || ''
      });
    }
  }, [emp]);

  if (activeModal?.id !== 'staffOverrideEditModal' || !emp) return null;

  const handleSave = () => {
    const empKey = getEmployeeKey(emp);
    updateEmployeeMaster(empKey, form);
    toast(`Saved employee master details for ${form.name}`, 'success');
    closeModal();
  };

  return (
    <div
      id="staff-override-edit-modal"
      className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-5 overflow-y-auto bg-slate-950/50 backdrop-blur-md"
    >
      <div className="relative w-full max-w-2xl my-auto rounded-[28px] p-1 bg-gradient-to-br from-white/95 via-white/85 to-indigo-50/50 border border-white/90 shadow-[0_25px_65px_-15px_rgba(15,23,42,0.22)] backdrop-blur-2xl overflow-hidden animate-popover z-10">
        <div className="rounded-[24px] bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 flex flex-col max-h-[88vh] overflow-hidden">
          {/* Header */}
          <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-gradient-to-r from-slate-50/90 via-white to-indigo-50/40 dark:from-slate-800 dark:to-slate-900 shrink-0">
            <div>
              <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                Staff Master &bull; Punch #{emp.punc || emp.sl || '—'}
              </span>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-1">
                {emp.name}
              </h3>
            </div>
            <button
              type="button"
              onClick={closeModal}
              className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/10 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center transition"
            >
              ✕
            </button>
          </div>

          {/* Form Body */}
          <div className="p-5 sm:p-6 space-y-4 overflow-y-auto custom-scrollbar text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">Full Legal Name</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-semibold text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">Mobile Phone (WhatsApp)</label>
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono font-semibold text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">Designation</label>
                <input
                  type="text"
                  value={form.desig}
                  onChange={(e) => setForm({ ...form, desig: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-semibold text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">Branch / Location Code</label>
                <select
                  value={form.loc}
                  onChange={(e) => setForm({ ...form, loc: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-bold text-slate-900 dark:text-white focus:outline-none"
                >
                  <option value="ALL">ALL (Consolidated)</option>
                  <option value="HQ">Hadapsar HQ / Pune Main</option>
                  <option value="WS">Workshop &amp; Bodyshop</option>
                  <option value="RW">Red Wing Sales</option>
                  <option value="BW">Big Wing Premium</option>
                  <option value="PS">Phursungi Branch</option>
                  <option value="SG">Sangvi Hub</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">Shift Timings</label>
                <input
                  type="text"
                  value={form.shift}
                  onChange={(e) => setForm({ ...form, shift: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono font-semibold text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">Monthly Benchmark Salary (₹)</label>
                <input
                  type="number"
                  value={form.salary}
                  onChange={(e) => setForm({ ...form, salary: Number(e.target.value) })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono font-bold text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">Date of Joining (DOJ)</label>
                <input
                  type="text"
                  value={form.doj}
                  onChange={(e) => setForm({ ...form, doj: e.target.value })}
                  placeholder="YYYY-MM-DD or DD-Mon-YYYY"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">Emergency Contact</label>
                <input
                  type="tel"
                  value={form.emeContact}
                  onChange={(e) => setForm({ ...form, emeContact: e.target.value })}
                  placeholder="Phone number"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono text-slate-900 dark:text-white focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-slate-100 dark:border-white/10 flex justify-end gap-2.5 bg-slate-50 dark:bg-slate-800/50 shrink-0">
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10 transition"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition"
            >
              Save Overrides
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
