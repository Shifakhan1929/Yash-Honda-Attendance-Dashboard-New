// Add New Employee & Provision User Modal matching dashboard-v1.html lines 3850-4193

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';

export default function AddEmployeeModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { activeDepartments, currentOrgKey, addEmployee } = useOrgStore();
  const { setProvisionedUsers } = useAuth();

  const isOpen = activeModal?.id === 'addEmployeeModal';
  const [submitting, setSubmitting] = useState(false);

  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    role: 'Employee',
    loc: 'Pune Main',
    dept: 'Workshop',
    desig: '',
    doj: new Date().toISOString().slice(0, 10),
    salary: 24000,
    shift: '09:30 - 19:30',
    password: 'Password@1',
    mustChangePassword: true
  });

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      toast('Please enter staff name', 'error');
      return;
    }
    if (!formData.phone.trim() || formData.phone.length < 10) {
      toast('Please enter a valid 10-digit mobile number', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const newPunch = String(Math.floor(1000 + Math.random() * 9000));
      const newEmp = {
        punc: newPunch,
        empKey: `punc_${newPunch}`,
        name: formData.name.trim(),
        desig: formData.desig || 'Staff',
        loc: formData.loc || 'ALL',
        deptName: formData.dept || 'WORKSHOP',
        phone: formData.phone.trim(),
        doj: formData.doj,
        shift: formData.shift || '09:30 - 19:30',
        salary: Number(formData.salary) || 24000,
        newJoiner: true,
        days: {},
        dayDetails: {}
      };

      const newUser = {
        id: `USR-${Date.now()}`,
        empKey: `punc_${newPunch}`,
        orgKey: currentOrgKey || 'yashhonda',
        name: formData.name.trim(),
        phone: formData.phone.trim(),
        password: formData.password || 'Password@1',
        role: formData.role,
        location: formData.loc,
        dept: formData.dept,
        desig: formData.desig || 'Staff',
        punch: newPunch,
        doj: formData.doj,
        salary: Number(formData.salary) || 24000,
        mustChangePassword: formData.mustChangePassword
      };

      if (addEmployee) {
        const res = await addEmployee(newEmp, newUser);
        if (res && res.ok === false) {
          toast('Failed to save employee to database: ' + (res.error || 'Unknown error'), 'error');
          setSubmitting(false);
          return;
        }
      }

      if (setProvisionedUsers) {
        setProvisionedUsers(prev => [newUser, ...(prev || [])]);
      }

      toast(`Successfully created ${formData.name} (Punch #${newPunch})`, 'success');
      closeModal();
    } catch (err) {
      toast('Error saving employee: ' + err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div id="modal-add-employee" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-white/10 shadow-2xl w-full max-w-xl max-h-[90vh] overflow-hidden flex flex-col transform transition-all animate-popover">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-white/[0.02]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold">
              <i className="fa-solid fa-user-plus text-sm"></i>
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Add New Employee &amp; Provision User</h3>
              <p className="text-[11px] text-slate-400">Create staff profile &amp; login</p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Body Form */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto custom-scrollbar space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Full Name *</label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. Ramesh Kulkarni"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Mobile Number (Login ID) *</label>
              <input
                type="tel"
                required
                maxLength={10}
                value={formData.phone}
                onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="e.g. 9822123456"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">User Role / Group *</label>
              <select
                value={formData.role}
                onChange={(e) => setFormData(prev => ({ ...prev, role: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none"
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

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Facility / Location *</label>
              <select
                value={formData.loc}
                onChange={(e) => setFormData(prev => ({ ...prev, loc: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none"
              >
                <option value="Pune Main">Pune Main</option>
                <option value="Workshop">Service Workshop</option>
                <option value="Red Wing">Red Wing</option>
                <option value="Big Wing">Big Wing</option>
                <option value="Phursungi">Phursungi</option>
                <option value="Sangvi">Sangvi</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Department</label>
              <input
                type="text"
                value={formData.dept}
                onChange={(e) => setFormData(prev => ({ ...prev, dept: e.target.value }))}
                placeholder="e.g. Service Workshop, Sales, Spares"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Designation / Role Title</label>
              <input
                type="text"
                value={formData.desig}
                onChange={(e) => setFormData(prev => ({ ...prev, desig: e.target.value }))}
                placeholder="e.g. Master Technician, Advisor"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Date of Joining (DOJ)</label>
              <input
                type="date"
                value={formData.doj}
                onChange={(e) => setFormData(prev => ({ ...prev, doj: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Monthly Gross Salary (₹)</label>
              <input
                type="number"
                value={formData.salary}
                onChange={(e) => setFormData(prev => ({ ...prev, salary: e.target.value }))}
                placeholder="24000"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-900 dark:text-white focus:outline-none"
              />
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-3 border-t border-slate-100 dark:border-white/10 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={closeModal}
              disabled={submitting}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition shadow-md cursor-pointer flex items-center gap-1.5"
            >
              <i className={`fa-solid ${submitting ? 'fa-spinner fa-spin' : 'fa-user-check'} text-xs`}></i>
              <span>{submitting ? 'Saving to Database…' : 'Add Staff & Provision Login'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
