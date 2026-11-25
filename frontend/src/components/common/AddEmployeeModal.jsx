// Add New Employee & Provision User Modal matching reference UI verbatim
// Features:
// - Exact 2-column layout with 4 rows of fields
// - Punch ID / Code input + Date of Joining
// - Green Provision Account Immediately callout box with default password explanation
// - Cancel and Save & Provision buttons
// - PostgreSQL persistence via OrgStoreContext + AuthContext

import React, { useState, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';

export default function AddEmployeeModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { currentOrgKey, addEmployee } = useOrgStore();
  const { setProvisionedUsers } = useAuth();

  const isOpen = activeModal?.id === 'addEmployeeModal' || activeModal?.id === 'addEmployee';
  const [submitting, setSubmitting] = useState(false);

  const initialForm = {
    name: '',
    phone: '',
    role: 'Employee',
    loc: 'Bigwing',
    dept: '',
    desig: '',
    punch: '',
    doj: new Date().toISOString().slice(0, 10),
    provisionImmediately: true
  };

  const [formData, setFormData] = useState(initialForm);

  useEffect(() => {
    if (isOpen) {
      setFormData(initialForm);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanName = formData.name.trim();
    const cleanPhone = formData.phone.replace(/\D/g, '');

    if (!cleanName) {
      toast('Please enter staff full name', 'error');
      return;
    }
    if (!cleanPhone || cleanPhone.length < 10) {
      toast('Please enter a valid 10-digit mobile number', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const punchId = formData.punch.trim() || String(Math.floor(100 + Math.random() * 900));
      const cleanDept = formData.dept.trim() || 'Service Workshop';
      const cleanDesig = formData.desig.trim() || 'Staff';
      const cleanLoc = formData.loc || 'Pune Main';

      const newEmp = {
        punc: punchId,
        empKey: `punc_${punchId}`,
        name: cleanName,
        desig: cleanDesig,
        loc: cleanLoc,
        deptName: cleanDept,
        phone: cleanPhone,
        doj: formData.doj || new Date().toISOString().slice(0, 10),
        shift: '09:30 - 18:30',
        salary: 24000,
        newJoiner: true,
        days: {},
        dayDetails: {}
      };

      let newUser = null;
      if (formData.provisionImmediately) {
        newUser = {
          id: `USR-${Date.now()}`,
          empKey: `punc_${punchId}`,
          orgKey: currentOrgKey || 'yashhonda',
          name: cleanName,
          phone: cleanPhone,
          password: cleanPhone, // Default password is phone number per card spec
          role: formData.role || 'Employee',
          location: cleanLoc,
          dept: cleanDept,
          desig: cleanDesig,
          punch: punchId,
          doj: formData.doj || new Date().toISOString().slice(0, 10),
          salary: 24000,
          mustChangePassword: true
        };
      }

      if (addEmployee) {
        const res = await addEmployee(newEmp, newUser);
        if (res && res.ok === false) {
          toast('Failed to save employee to database: ' + (res.error || 'Unknown error'), 'error');
          setSubmitting(false);
          return;
        }
      }

      if (newUser && setProvisionedUsers) {
        setProvisionedUsers(prev => [newUser, ...(prev || [])]);
      }

      toast(`Successfully created ${cleanName} (Punch #${punchId})`, 'success');
      closeModal();
    } catch (err) {
      toast('Error saving employee: ' + err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      id="modal-add-employee"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) closeModal();
      }}
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-2xl w-full max-w-xl max-h-[92vh] overflow-hidden flex flex-col transform transition-all animate-popover">
        {/* Header */}
        <div className="px-6 pt-5 pb-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold shrink-0">
              <i className="fa-solid fa-user-plus text-base"></i>
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white leading-tight">
                Add New Employee &amp; Provision User
              </h3>
              <p className="text-xs text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                Create staff profile &amp; login
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            disabled={submitting}
            className="w-8 h-8 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center hover:bg-slate-100 dark:hover:bg-white/5 transition cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-base"></i>
          </button>
        </div>

        {/* Body Form */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="p-6 overflow-y-auto custom-scrollbar space-y-4 flex-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3.5">
            {/* ROW 1: Full Name & Mobile */}
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. Ramesh Kulkarni"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-black/30 border border-slate-200/90 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                Mobile Number (Login ID) *
              </label>
              <input
                type="tel"
                required
                maxLength={10}
                value={formData.phone}
                onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="e.g.  9822123456"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-black/30 border border-slate-200/90 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white font-mono placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
              />
            </div>

            {/* ROW 2: User Role / Group & Facility / Location */}
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                User Role / Group *
              </label>
              <select
                value={formData.role}
                onChange={(e) => setFormData(prev => ({ ...prev, role: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-black/30 border border-slate-200/90 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition cursor-pointer"
              >
                <option value="Employee">Employee (Staff)</option>
                <option value="Manager">Manager</option>
                <option value="HR">HR</option>
                <option value="Finance">Finance</option>
                <option value="Auditor">Auditor</option>
                <option value="Admin">Admin</option>
                <option value="CEO">CEO</option>
                <option value="Owner">Owner</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                Facility / Location *
              </label>
              <select
                value={formData.loc}
                onChange={(e) => setFormData(prev => ({ ...prev, loc: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-black/30 border border-slate-200/90 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition cursor-pointer"
              >
                <option value="Bigwing">Bigwing</option>
                <option value="Phursungi">Phursungi</option>
                <option value="Redwing">Redwing</option>
                <option value="Wadki">Wadki</option>
                <option value="Saswad">Saswad</option>
                <option value="Urlikanchan">Urlikanchan</option>
                <option value="BT Gowde">BT Gowde</option>
                <option value="Sasangenagar">Sasangenagar</option>
              </select>
            </div>

            {/* ROW 3: Department & Designation */}
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                Department
              </label>
              <input
                type="text"
                value={formData.dept}
                onChange={(e) => setFormData(prev => ({ ...prev, dept: e.target.value }))}
                placeholder="e.g. Service Workshop, Sales, Spares"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-black/30 border border-slate-200/90 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                Designation
              </label>
              <input
                type="text"
                value={formData.desig}
                onChange={(e) => setFormData(prev => ({ ...prev, desig: e.target.value }))}
                placeholder="e.g. Service Advisor, Sales Exec"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-black/30 border border-slate-200/90 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
              />
            </div>

            {/* ROW 4: Punch ID / Code & Date of Joining */}
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                Punch ID / Code
              </label>
              <input
                type="text"
                value={formData.punch}
                onChange={(e) => setFormData(prev => ({ ...prev, punch: e.target.value }))}
                placeholder="e.g. 167"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-black/30 border border-slate-200/90 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white font-mono placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                Date of Joining
              </label>
              <input
                type="date"
                value={formData.doj}
                onChange={(e) => setFormData(prev => ({ ...prev, doj: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-black/30 border border-slate-200/90 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition cursor-pointer"
              />
            </div>
          </div>

          {/* Provisioning Callout Card */}
          <div className="rounded-2xl p-4 bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-300/80 dark:border-emerald-600/30 transition">
            <label className="flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={formData.provisionImmediately}
                onChange={(e) => setFormData(prev => ({ ...prev, provisionImmediately: e.target.checked }))}
                className="w-4 h-4 text-emerald-600 bg-white dark:bg-slate-900 border-emerald-400 rounded focus:ring-emerald-500 accent-emerald-600 cursor-pointer"
              />
              <span className="font-bold text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
                Provision Account Immediately
              </span>
            </label>
            <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1 pl-6.5 leading-relaxed">
              Default password is phone number. Password change enforced on first login.
            </p>
          </div>
          </div>

          {/* Fixed / Pinned Sticky Footer Actions */}
          <div className="px-6 py-4 border-t border-slate-100 dark:border-white/10 bg-slate-50/90 dark:bg-slate-900/95 backdrop-blur-sm flex items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              onClick={closeModal}
              disabled={submitting}
              className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              id="btn-save-new-employee"
              disabled={submitting}
              className="px-6 py-2.5 rounded-xl bg-[#00875a] hover:bg-[#00734c] active:bg-[#00603e] text-white text-xs sm:text-sm font-bold shadow-md hover:shadow-lg transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <i className="fa-solid fa-spinner fa-spin text-xs"></i>
              ) : (
                <i className="fa-solid fa-check text-xs"></i>
              )}
              <span>Save &amp; Provision</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
