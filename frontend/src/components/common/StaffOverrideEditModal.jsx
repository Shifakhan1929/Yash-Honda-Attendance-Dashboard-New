// Employee Master Edit Card Modal
// Directly persists employee master, shift, personal, status/termination, and audit changes to PostgreSQL

import React, { useState, useEffect, useMemo } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { DEALERSHIP_LOCATIONS, MONTHS } from '../../utils/constants';
import { getEmployeeKey } from '../../utils/dateHelpers';
import { resetUserPassword } from '../../api/apiClient';
import MultiShiftSelector from './MultiShiftSelector';

const INITIAL_FORM = {
  name: '',
  deptId: '',
  deptName: '',
  desig: '',
  loc: 'Bigwing',
  doj: '',
  salary: 0,
  shift: '',
  isDynamicShift: false,
  assignedShiftId: 'shift_general',
  assignedShifts: [],
  phone: '',
  email: '',
  emePerson: '',
  emeContact: '',
  dob: '',
  dobMonth: '',
  source: '',
  role: 'Employee',
  terminationType: 'active', // 'active' | 'full_month' | 'specific_date'
  terminationDate: '',
  auditNotes: ''
};

function getInitials(name) {
  const parts = String(name || 'EM').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default function StaffOverrideEditModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { updateEmployeeMaster, deleteEmployeeMaster, shifts, activeDepartments, orgBranches, currentOrgKey } = useOrgStore();
  const { currentUser, hasRbacPermission } = useAuth();

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);
  const canResetPassword = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'accessMgt_resetPassword') : false);

  const emp = activeModal?.payload?.employee;
  const defaultShift = (shifts || []).find(s => s.is_default) || (shifts || [])[0];
  const activeShifts = (shifts || []).filter(s => s.is_active);

  const [saving, setSaving] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [form, setForm] = useState(INITIAL_FORM);

  const isModalOpen = (
    activeModal?.id === 'staffOverrideEditModal' ||
    activeModal?.id === 'staffOverrideModal' ||
    activeModal?.id === 'staffOverride'
  ) && Boolean(emp);

  // Populate form from selected employee whenever modal opens
  useEffect(() => {
    if (!emp || !isModalOpen) return;

    const meta = emp.extra_meta || emp.extraMeta || {};
    const isTerminated = Boolean(emp.terminated || emp.isTerminated || meta.terminated);
    const termDate = emp.terminationDate || meta.terminationDate || '';
    const inferredTermType = meta.terminationType || (isTerminated ? (termDate ? 'specific_date' : 'full_month') : 'active');

    setForm({
      name: emp.name || '',
      deptId: emp.dept_id || emp.deptId || '',
      deptName: emp.dept_name || emp.deptName || emp._deptName || emp.dept || '',
      desig: emp.desig || '',
      loc: emp.loc || 'Bigwing',
      doj: emp.doj || '',
      salary: emp.salary ?? 0,
      shift: emp.shift || (defaultShift ? `${defaultShift.start_time} - ${defaultShift.end_time}` : '09:30 - 18:30'),
      isDynamicShift: Boolean(emp.isDynamicShift ?? emp.is_dynamic_shift),
      assignedShiftId: emp.assignedShiftId || emp.assigned_shift_id || defaultShift?.shift_id || 'shift_general',
      assignedShifts: Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 0
        ? emp.assignedShifts
        : [{
            shiftId: emp.assignedShiftId || emp.assigned_shift_id || defaultShift?.shift_id || 'shift_general',
            isPrimary: true,
            applicableDays: [0, 1, 2, 3, 4, 5, 6]
          }],
      phone: emp.phone || '',
      email: emp.email || '',
      emePerson: emp.emePerson || emp.eme_person || '',
      emeContact: emp.emeContact || emp.eme_contact || '',
      dob: emp.dob || '',
      dobMonth: emp.dobMonth || emp.dob_month || '',
      source: emp.source || '',
      role: emp.role || emp.role_key || 'Employee',
      terminationType: inferredTermType,
      terminationDate: termDate,
      auditNotes: meta.auditNotes || emp.auditNotes || ''
    });
    setErrorMsg('');
  }, [emp, isModalOpen, defaultShift]);

  // Escape key closes modal (discards unsaved changes)
  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, saving, closeModal]);

  const deptOptions = useMemo(() => {
    const list = (activeDepartments || []).map(d => ({ id: d.id, name: d.name }));
    if (form.deptName && !list.some(d => d.name === form.deptName)) {
      list.unshift({ id: form.deptId || form.deptName, name: form.deptName });
    }
    return list;
  }, [activeDepartments, form.deptName, form.deptId]);

  const locationOptions = useMemo(() => {
    const set = new Set(orgBranches && orgBranches.length ? orgBranches : DEALERSHIP_LOCATIONS);
    if (form.loc && form.loc !== 'ALL') set.add(form.loc);
    return Array.from(set);
  }, [form.loc, orgBranches]);

  if (!isModalOpen) return null;

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    setErrorMsg('');

    if (!form.name.trim()) {
      setErrorMsg('Employee name is required.');
      return;
    }
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setErrorMsg('Please enter a valid official email address.');
      return;
    }
    if (form.terminationType === 'specific_date' && !form.terminationDate) {
      setErrorMsg('Please select a termination effective date.');
      return;
    }

    const terminated = form.terminationType !== 'active';
    const payload = {
      name: form.name.trim(),
      deptId: form.deptId || undefined,
      deptName: form.deptName.trim(),
      desig: form.desig.trim(),
      loc: form.loc,
      doj: form.doj.trim(),
      salary: Number(form.salary) || 0,
      shift: form.shift,
      isDynamicShift: form.isDynamicShift,
      assignedShiftId: form.assignedShiftId,
      assignedShifts: form.assignedShifts,
      phone: form.phone.trim(),
      email: form.email.trim(),
      emePerson: form.emePerson.trim(),
      emeContact: form.emeContact.trim(),
      dob: form.dob.trim(),
      dobMonth: form.dobMonth.trim(),
      source: form.source.trim(),
      role: form.role,
      terminated,
      terminationType: form.terminationType,
      terminationDate: form.terminationType === 'specific_date' ? form.terminationDate : '',
      status: terminated ? 'inactive' : 'active',
      auditNotes: form.auditNotes.trim()
    };

    setSaving(true);
    try {
      const empKey = getEmployeeKey(emp);
      const res = await updateEmployeeMaster(empKey, payload);
      if (res && res.ok === false) {
        setErrorMsg(res.error || 'Failed to update employee in database.');
        setSaving(false);
        return;
      }
      toast(`Saved changes for ${payload.name}`, 'success');
      closeModal();
    } catch (err) {
      setErrorMsg(err?.message || 'Error occurred while saving employee.');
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
      setErrorMsg(err?.message || 'Error occurred while deleting employee');
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = {
    backgroundColor: '#FFFBFB',
    border: '1px solid #FECACA',
    color: '#0F172A'
  };

  const labelCls = 'text-[11px] font-bold text-slate-700 block mb-1.5';
  const inputCls = 'w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-red-500/35 transition';

  return (
    <div
      id="staff-override-edit-modal"
      onClick={() => { if (!saving) closeModal(); }}
      className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm overflow-hidden"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #FECACA',
          borderTop: '4px solid #DC2626',
          boxShadow: '0 25px 60px -15px rgba(220, 38, 38, 0.25)',
          height: 'min(90vh, 860px)'
        }}
        className="relative w-full max-w-4xl rounded-[26px] flex flex-col overflow-hidden animate-popover"
      >
        {/* FIXED HEADER */}
        <div
          style={{
            background: 'linear-gradient(90deg, #FFF5F5 0%, #FFFFFF 65%)',
            borderBottom: '1px solid #FEE2E2'
          }}
          className="px-5 py-4 sm:px-7 sm:py-5 flex items-center justify-between gap-4 shrink-0"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                boxShadow: '0 6px 16px rgba(220, 38, 38, 0.28)'
              }}
              className="w-12 h-12 rounded-2xl text-white font-extrabold text-base flex items-center justify-center shrink-0 tracking-wide"
            >
              {getInitials(form.name || emp.name)}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  style={{
                    backgroundColor: '#FEE2E2',
                    color: '#991B1B',
                    border: '1px solid #FECACA'
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider"
                >
                  <span style={{ backgroundColor: '#DC2626' }} className="w-1.5 h-1.5 rounded-full"></span>
                  Edit Mode
                </span>
                <span
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#7F1D1D',
                    border: '1px solid #FECACA'
                  }}
                  className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold"
                >
                  Punch #{emp.punc || emp.sl || '—'}
                </span>
                {form.deptName && (
                  <span
                    style={{
                      backgroundColor: '#FFF5F5',
                      color: '#991B1B',
                      border: '1px solid #FECACA'
                    }}
                    className="px-2.5 py-0.5 rounded-full text-[10px] font-bold truncate max-w-[180px]"
                  >
                    {form.deptName}
                  </span>
                )}
              </div>
              <h3 style={{ color: '#0F172A' }} className="text-base sm:text-lg font-black tracking-tight mt-1 truncate">
                {form.name || emp.name}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={closeModal}
            disabled={saving}
            style={{ color: '#991B1B', border: '1px solid #FECACA', backgroundColor: '#FFFFFF' }}
            className="px-3 h-9 rounded-xl hover:bg-red-50 flex items-center justify-center gap-1.5 text-xs font-bold transition cursor-pointer shrink-0 disabled:opacity-50"
            title="Discard changes and exit"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
            <span className="hidden sm:inline">Exit</span>
          </button>
        </div>

        {/* FORM WITH SCROLLABLE BODY & FIXED FOOTER */}
        <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          {/* SCROLLABLE CONTENT AREA */}
          <div
            style={{ backgroundColor: '#FFFBFB' }}
            className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-5 sm:p-7 space-y-5 text-xs"
          >
            {errorMsg && (
              <div
                style={{ backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B' }}
                className="p-3.5 rounded-2xl text-xs font-semibold flex items-center gap-2.5"
              >
                <i style={{ color: '#DC2626' }} className="fa-solid fa-circle-exclamation text-sm shrink-0"></i>
                <span>{errorMsg}</span>
              </div>
            )}

            {/* SECTION 1: EMPLOYMENT DETAILS */}
            <section
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
              className="rounded-2xl p-5 space-y-4 shadow-2xs"
            >
              <div style={{ borderBottom: '1px solid #FEE2E2' }} className="pb-3 flex items-center gap-2.5">
                <span
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-xs shrink-0"
                >
                  <i className="fa-solid fa-briefcase"></i>
                </span>
                <div>
                  <h4 style={{ color: '#0F172A' }} className="text-sm font-extrabold">Employment Details</h4>
                  <p style={{ color: '#64748B' }} className="text-[11px]">Core roster identity, branch, role, and shift assignment</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="sm:col-span-2 lg:col-span-1">
                  <label className={labelCls}>
                    Employee Name <span style={{ color: '#DC2626' }}>*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    style={inputStyle}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Punch Code (Biometric ID)</label>
                  <input
                    type="text"
                    readOnly
                    value={`#${emp.punc || emp.sl || '—'}`}
                    style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', color: '#64748B' }}
                    className={`${inputCls} font-mono cursor-not-allowed`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Department</label>
                  <select
                    value={form.deptName}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = deptOptions.find(d => d.name === val);
                      setForm({ ...form, deptName: val, deptId: match?.id || form.deptId });
                    }}
                    style={inputStyle}
                    className={`${inputCls} cursor-pointer`}
                  >
                    <option value="">Select Department</option>
                    {deptOptions.map(d => (
                      <option key={d.id} value={d.name}>{d.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Designation / Role</label>
                  <input
                    type="text"
                    value={form.desig}
                    onChange={(e) => setForm({ ...form, desig: e.target.value })}
                    placeholder="e.g. Service Advisor, Technician"
                    style={inputStyle}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Facility / Branch</label>
                  <select
                    value={form.loc}
                    onChange={(e) => setForm({ ...form, loc: e.target.value })}
                    style={inputStyle}
                    className={`${inputCls} cursor-pointer`}
                  >
                    <option value="ALL">ALL (Consolidated)</option>
                    {locationOptions.map(loc => (
                      <option key={loc} value={loc}>{loc}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Date of Joining (DOJ)</label>
                  <input
                    type="text"
                    value={form.doj}
                    onChange={(e) => setForm({ ...form, doj: e.target.value })}
                    placeholder="YYYY-MM-DD or DD-Mon-YYYY"
                    style={inputStyle}
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Monthly Benchmark Salary (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={form.salary}
                    onChange={(e) => setForm({ ...form, salary: Number(e.target.value) })}
                    style={inputStyle}
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className={labelCls}>System Access Role</label>
                  <select
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                    style={inputStyle}
                    className={`${inputCls} cursor-pointer`}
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
              </div>

              {/* Shift Timings Sub-Card (Multi-Shift up to 3) */}
              <div
                style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA' }}
                className="p-4 rounded-xl space-y-3"
              >
                <MultiShiftSelector
                  value={form.assignedShifts}
                  onChange={(nextShifts) => {
                    const primary = nextShifts.find(a => a.isPrimary) || nextShifts[0];
                    const chosen = (shifts || []).find(s => s.shift_id === primary?.shiftId);
                    const shiftStr = chosen ? `${chosen.start_time} - ${chosen.end_time}` : form.shift;
                    setForm(prev => ({
                      ...prev,
                      isDynamicShift: true,
                      assignedShiftId: primary?.shiftId || prev.assignedShiftId,
                      assignedShifts: nextShifts,
                      shift: shiftStr
                    }));
                  }}
                  shifts={shifts}
                  disabled={saving}
                />
              </div>
            </section>

            {/* SECTION 2: CONTACT & EMERGENCY */}
            <section
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
              className="rounded-2xl p-5 space-y-4 shadow-2xs"
            >
              <div style={{ borderBottom: '1px solid #FEE2E2' }} className="pb-3 flex items-center gap-2.5">
                <span
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-xs shrink-0"
                >
                  <i className="fa-solid fa-address-book"></i>
                </span>
                <div>
                  <h4 style={{ color: '#0F172A' }} className="text-sm font-extrabold">Contact &amp; Emergency</h4>
                  <p style={{ color: '#64748B' }} className="text-[11px]">Login mobile number, official email, and emergency contact details</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Mobile Number (WhatsApp / Login ID)</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="10-digit mobile number"
                    style={inputStyle}
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Official Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="name@yashhonda.com"
                    style={inputStyle}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Emergency Contact Person</label>
                  <input
                    type="text"
                    value={form.emePerson}
                    onChange={(e) => setForm({ ...form, emePerson: e.target.value })}
                    placeholder="Full name of contact person"
                    style={inputStyle}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Emergency Phone</label>
                  <input
                    type="tel"
                    value={form.emeContact}
                    onChange={(e) => setForm({ ...form, emeContact: e.target.value })}
                    placeholder="Emergency phone number"
                    style={inputStyle}
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>
            </section>

            {/* SECTION 3: PERSONAL DETAILS */}
            <section
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
              className="rounded-2xl p-5 space-y-4 shadow-2xs"
            >
              <div style={{ borderBottom: '1px solid #FEE2E2' }} className="pb-3 flex items-center gap-2.5">
                <span
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-xs shrink-0"
                >
                  <i className="fa-solid fa-id-card"></i>
                </span>
                <div>
                  <h4 style={{ color: '#0F172A' }} className="text-sm font-extrabold">Personal Details</h4>
                  <p style={{ color: '#64748B' }} className="text-[11px]">Date of birth and recruitment origin</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Date of Birth (DOB)</label>
                  <input
                    type="text"
                    value={form.dob}
                    onChange={(e) => setForm({ ...form, dob: e.target.value })}
                    placeholder="YYYY-MM-DD or DD-Mon-YYYY"
                    style={inputStyle}
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className={labelCls}>DOB Month</label>
                  <select
                    value={form.dobMonth}
                    onChange={(e) => setForm({ ...form, dobMonth: e.target.value })}
                    style={inputStyle}
                    className={`${inputCls} cursor-pointer`}
                  >
                    <option value="">Select Month</option>
                    {MONTHS.map(m => (
                      <option key={m.name} value={m.name}>{m.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Recruitment Source</label>
                  <input
                    type="text"
                    value={form.source}
                    onChange={(e) => setForm({ ...form, source: e.target.value })}
                    placeholder="e.g. Direct, Referral, Portal"
                    style={inputStyle}
                    className={inputCls}
                  />
                </div>
              </div>
            </section>

            {/* SECTION 4: EMPLOYEE STATUS & TERMINATION */}
            <section
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
              className="rounded-2xl p-5 space-y-4 shadow-2xs"
            >
              <div style={{ borderBottom: '1px solid #FEE2E2' }} className="pb-3 flex items-center gap-2.5">
                <span
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-xs shrink-0"
                >
                  <i className="fa-solid fa-user-shield"></i>
                </span>
                <div>
                  <h4 style={{ color: '#0F172A' }} className="text-sm font-extrabold">Employee Status &amp; Termination</h4>
                  <p style={{ color: '#64748B' }} className="text-[11px]">Controls roster visibility, login access, and muster termination tracking</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    value: 'active',
                    title: 'Active Staff',
                    desc: 'Roster & login enabled',
                    dot: '#059669',
                    activeBg: '#ECFDF5',
                    activeBorder: '#34D399',
                    activeText: '#065F46'
                  },
                  {
                    value: 'full_month',
                    title: 'Terminated for Full Month',
                    desc: 'Marked left for entire month',
                    dot: '#DC2626',
                    activeBg: '#FEF2F2',
                    activeBorder: '#F87171',
                    activeText: '#991B1B'
                  },
                  {
                    value: 'specific_date',
                    title: 'Terminated from Specific Date',
                    desc: 'Active before effective date',
                    dot: '#D97706',
                    activeBg: '#FFFBEB',
                    activeBorder: '#FBBF24',
                    activeText: '#92400E'
                  }
                ].map(opt => {
                  const selected = form.terminationType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setForm(prev => ({
                        ...prev,
                        terminationType: opt.value,
                        terminationDate: opt.value === 'specific_date' ? prev.terminationDate : ''
                      }))}
                      style={
                        selected
                          ? {
                              backgroundColor: opt.activeBg,
                              border: `1.5px solid ${opt.activeBorder}`,
                              color: opt.activeText
                            }
                          : {
                              backgroundColor: '#FFFBFB',
                              border: '1px solid #FECACA',
                              color: '#475569'
                            }
                      }
                      className="p-3.5 rounded-xl text-left transition cursor-pointer flex items-start gap-2.5"
                    >
                      <span
                        style={{ backgroundColor: opt.dot }}
                        className="w-2.5 h-2.5 rounded-full mt-1 shrink-0"
                      ></span>
                      <div>
                        <div className="text-xs font-extrabold">{opt.title}</div>
                        <div className="text-[10.5px] opacity-80 mt-0.5">{opt.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {form.terminationType === 'specific_date' && (
                <div
                  style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A' }}
                  className="p-3.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div style={{ color: '#92400E' }} className="text-xs font-extrabold">
                      Termination Effective Date <span style={{ color: '#DC2626' }}>*</span>
                    </div>
                    <div style={{ color: '#B45309' }} className="text-[11px]">
                      Employee will be marked as Left / Terminated starting from this date
                    </div>
                  </div>
                  <input
                    type="date"
                    required
                    value={form.terminationDate}
                    onChange={(e) => setForm({ ...form, terminationDate: e.target.value })}
                    style={{ backgroundColor: '#FFFFFF', border: '1px solid #F59E0B', color: '#0F172A' }}
                    className="rounded-xl px-3 py-2 font-mono text-xs font-bold focus:outline-none"
                  />
                </div>
              )}
            </section>

            {/* SECTION 5: AUDIT NOTES */}
            <section
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
              className="rounded-2xl p-5 space-y-3 shadow-2xs"
            >
              <div style={{ borderBottom: '1px solid #FEE2E2' }} className="pb-3 flex items-center gap-2.5">
                <span
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-xs shrink-0"
                >
                  <i className="fa-solid fa-clipboard-list"></i>
                </span>
                <div>
                  <h4 style={{ color: '#0F172A' }} className="text-sm font-extrabold">Audit Notes</h4>
                  <p style={{ color: '#64748B' }} className="text-[11px]">Reason for changes and administrative remarks</p>
                </div>
              </div>

              <textarea
                rows={3}
                value={form.auditNotes}
                onChange={(e) => setForm({ ...form, auditNotes: e.target.value })}
                placeholder="Enter reason for master update, department transfer, shift change, or status update..."
                style={inputStyle}
                className="w-full rounded-xl p-3 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-red-500/35"
              />
            </section>
          </div>

          {/* FIXED FOOTER */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              borderTop: '1px solid #FEE2E2'
            }}
            className="px-5 py-4 sm:px-7 flex items-center justify-between gap-3 shrink-0"
          >
            <div className="flex items-center gap-2 flex-wrap">
              {isSovereign && (
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={saving || resettingPassword}
                  style={{
                    backgroundColor: '#FEF2F2',
                    border: '1px solid #FCA5A5',
                    color: '#DC2626'
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold hover:bg-red-100 transition cursor-pointer disabled:opacity-50"
                >
                  <i className="fa-solid fa-trash-can mr-1.5 text-xs"></i>
                  Delete Employee
                </button>
              )}

              {canResetPassword && (
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(true)}
                  disabled={saving || resettingPassword || !emp?.phone}
                  style={{
                    backgroundColor: '#FFFBEB',
                    border: '1px solid #FDE68A',
                    color: '#92400E'
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold hover:bg-amber-100 transition cursor-pointer disabled:opacity-50"
                  title={!emp?.phone ? 'Employee has no registered mobile number' : 'Reset employee password to registered mobile number'}
                >
                  <i className="fa-solid fa-key mr-1.5 text-xs"></i>
                  Reset Password
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={closeModal}
                disabled={saving}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  color: '#475569'
                }}
                className="px-4 py-2.5 rounded-xl text-xs font-bold hover:bg-slate-50 transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 55%, #B91C1C 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 8px 20px -4px rgba(220, 38, 38, 0.4)'
                }}
                className="px-5 py-2.5 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center gap-2 disabled:opacity-50 hover:opacity-95 active:scale-95"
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

      {/* Reset Password Confirmation Modal */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-2xl border border-red-200 border-t-4 border-t-red-600 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-key text-sm"></i>
              </div>
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">
                  Are you sure you want to reset the password for {emp.name}?
                </h4>
                <p className="text-xs text-slate-500 mt-1">
                  This will reset their password to their registered mobile number, invalidate active sessions, and require a password change on next login.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-red-50/50 border border-red-100 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Employee Name:</span>
                <span className="font-bold text-slate-900">{emp.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-medium">Registered Mobile:</span>
                <span className="font-mono font-bold text-red-700">{emp.phone || 'Not Set'}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={resettingPassword}
                onClick={() => setShowResetConfirm(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resettingPassword}
                onClick={async () => {
                  setResettingPassword(true);
                  try {
                    const res = await resetUserPassword({
                      orgKey: currentOrgKey || 'yashhonda',
                      targetEmpKey: getEmployeeKey(emp),
                      targetPhone: emp.phone,
                      targetName: emp.name
                    });
                    if (res && res.ok) {
                      toast(res.message || `Password reset for ${emp.name}.`, 'success');
                      setShowResetConfirm(false);
                    } else {
                      toast(res?.error || 'Failed to reset password.', 'error');
                    }
                  } catch (err) {
                    toast(err?.message || 'Error resetting password.', 'error');
                  } finally {
                    setResettingPassword(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                {resettingPassword ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                    <span>Resetting...</span>
                  </>
                ) : (
                  <span>Confirm Password Reset</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
