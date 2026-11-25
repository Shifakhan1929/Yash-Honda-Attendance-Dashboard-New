// Prismatic Individual Employee Master Edit Modal matching dashboard-v1.html lines 4376-4880
// Directly persists employee changes to PostgreSQL database

import React, { useState, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { getEmployeeKey } from '../../utils/dateHelpers';

export default function StaffOverrideEditModal() {
  const { activeModal, closeModal, openModal, toast } = useModal();
  const { updateEmployeeMaster, deleteEmployeeMaster } = useOrgStore();
  const { currentUser } = useAuth();

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);

  const emp = activeModal?.payload?.employee;

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [form, setForm] = useState({
    name: '',
    phone: '',
    desig: '',
    deptName: '',
    loc: '',
    shift: '',
    salary: 0,
    doj: '',
    emePerson: '',
    emeContact: '',
    role: 'Employee',
    status: 'active'
  });

  useEffect(() => {
    if (emp) {
      setForm({
        name: emp.name || '',
        phone: emp.phone || '',
        desig: emp.desig || '',
        deptName: emp.dept_name || emp.deptName || emp._deptName || emp.dept || 'WORKSHOP',
        loc: emp.loc || 'ALL',
        shift: emp.shift || '09:30 TO 18:30',
        salary: emp.salary || 24000,
        doj: emp.doj || '',
        emePerson: emp.emePerson || emp.eme_person || '',
        emeContact: emp.emeContact || emp.eme_contact || '',
        role: emp.role || emp.role_key || 'Employee',
        status: (emp.status || emp.extra_meta?.status || (emp.isActive === false ? 'inactive' : 'active')).toLowerCase()
      });
      setErrorMsg('');
    }
  }, [emp]);

  const isModalOpen = (
    activeModal?.id === 'staffOverrideEditModal' ||
    activeModal?.id === 'staffOverrideModal' ||
    activeModal?.id === 'staffOverride'
  ) && Boolean(emp);

  if (!isModalOpen) return null;

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    setErrorMsg('');

    if (!form.name.trim()) {
      setErrorMsg('Full legal name is required.');
      return;
    }

    setSaving(true);
    try {
      const empKey = getEmployeeKey(emp);
      const res = await updateEmployeeMaster(empKey, form);
      if (res && res.ok === false) {
        setErrorMsg(res.error || 'Failed to update employee in database.');
        setSaving(false);
        return;
      }
      toast(`Saved employee master details for ${form.name}`, 'success');
      closeModal();
    } catch (err) {
      setErrorMsg(err.message || 'Error occurred while saving employee');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const msg = `Are you sure you want to delete employee "${emp.name}" (Punch #${emp.punc || '—'})?\n\nThis will permanently remove the employee from the PostgreSQL database registry.`;
    if (!window.confirm(msg)) return;

    setErrorMsg('');
    setSaving(true);
    try {
      const empKey = getEmployeeKey(emp);
      const res = await deleteEmployeeMaster(empKey);
      if (res && res.ok === false) {
        setErrorMsg(res.error || 'Failed to delete employee from database.');
        setSaving(false);
        return;
      }
      toast(`Employee "${emp.name}" removed from database`, 'success');
      closeModal();
    } catch (err) {
      setErrorMsg(err.message || 'Error occurred while deleting employee');
    } finally {
      setSaving(false);
    }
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
              disabled={saving}
              className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/10 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
            >
              ✕
            </button>
          </div>

          {/* Form Body */}
          <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="p-5 sm:p-6 space-y-4 overflow-y-auto custom-scrollbar text-xs flex-1">
              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                  <i className="fa-solid fa-circle-exclamation shrink-0"></i>
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Full Legal Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Mobile Phone (WhatsApp / Login ID)
                  </label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={form.deptName}
                    onChange={(e) => setForm({ ...form, deptName: e.target.value })}
                    placeholder="e.g. Service Workshop, Sales, Spares"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Designation
                  </label>
                  <input
                    type="text"
                    value={form.desig}
                    onChange={(e) => setForm({ ...form, desig: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Branch / Location Code
                  </label>
                  <select
                    value={form.loc}
                    onChange={(e) => setForm({ ...form, loc: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  >
                    <option value="ALL">ALL (Consolidated)</option>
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

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Shift Timings
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      value={form.shift}
                      onChange={(e) => setForm({ ...form, shift: e.target.value })}
                      placeholder="09:30 TO 18:30"
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl pl-3 pr-10 py-2 font-mono font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                    />
                    <button
                      type="button"
                      onClick={() => openModal('clockPickerModal', {
                        title: 'Set Shift Start Time',
                        initialTime: form.shift.includes('TO') ? form.shift.split('TO')[0].trim() : (form.shift.includes('-') ? form.shift.split('-')[0].trim() : '09:30'),
                        onSelect: (selectedTime) => {
                          const separator = form.shift.includes('TO') ? ' TO ' : ' - ';
                          const parts = form.shift.includes('TO') ? form.shift.split('TO') : form.shift.split('-');
                          const endTime = parts.length > 1 ? parts[1].trim() : '18:30';
                          setForm(prev => ({ ...prev, shift: `${selectedTime}${separator}${endTime}` }));
                        }
                      })}
                      className="absolute right-2 px-2 py-1 rounded-lg hover:bg-slate-200 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 hover:text-indigo-600 transition cursor-pointer"
                      title="Pick shift start time via radial clock"
                    >
                      <i className="fa-solid fa-clock text-xs"></i>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Monthly Benchmark Salary (₹)
                  </label>
                  <input
                    type="number"
                    value={form.salary}
                    onChange={(e) => setForm({ ...form, salary: Number(e.target.value) })}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Date of Joining (DOJ)
                  </label>
                  <input
                    type="text"
                    value={form.doj}
                    onChange={(e) => setForm({ ...form, doj: e.target.value })}
                    placeholder="YYYY-MM-DD or DD-Mon-YYYY"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Emergency Contact Person
                  </label>
                  <input
                    type="text"
                    value={form.emePerson}
                    onChange={(e) => setForm({ ...form, emePerson: e.target.value })}
                    placeholder="Name"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Emergency Phone
                  </label>
                  <input
                    type="tel"
                    value={form.emeContact}
                    onChange={(e) => setForm({ ...form, emeContact: e.target.value })}
                    placeholder="Phone number"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    User Role / Group
                  </label>
                  <select
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  >
                    <option value="Employee">Employee (Staff)</option>
                    <option value="Manager">Manager</option>
                    <option value="HR">HR Executive</option>
                    <option value="Finance">Finance Officer</option>
                    <option value="Auditor">Internal Auditor</option>
                    <option value="CEO">CEO / Director</option>
                    <option value="Admin">System Admin</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    Account Status
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                    className={`w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/40 ${form.status === 'active' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                  >
                    <option value="active">Active (Roster &amp; Login Enabled)</option>
                    <option value="inactive">Deactivated / Suspended</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-slate-800/50 shrink-0">
              <div>
                {isSovereign && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    disabled={saving}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition cursor-pointer border border-rose-200 dark:border-rose-900/50"
                  >
                    <i className="fa-solid fa-trash-can mr-1.5 text-xs"></i>
                    Delete Employee
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={saving}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                >
                  {saving ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                      <span>Saving Changes...</span>
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-check text-xs"></i>
                      <span>Save Changes</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
