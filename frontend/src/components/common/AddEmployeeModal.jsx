// Add New Employee & Provision User Modal matching reference UI verbatim
// Features:
// - Exact 2-column layout with 4 rows of fields
// - Punch ID / Code input + Date of Joining
// - Green Provision Account Immediately callout box with default password explanation
// - Cancel and Save & Provision buttons
// - PostgreSQL persistence via OrgStoreContext + AuthContext

import React, { useState, useEffect, useMemo } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import MultiShiftSelector from './MultiShiftSelector';

const DEFAULT_DEPARTMENTS = [
  'Service Workshop',
  'Sales',
  'Spares',
  'Accounts',
  'HR & Admin',
  'Insurance',
  'Accessories',
  'CRM / Telecalling'
];

const DEFAULT_DESIGNATIONS = [
  'Service Advisor',
  'Technician',
  'Mechanic',
  'Sales Executive',
  'Team Leader',
  'Spares Executive',
  'Accountant',
  'Telecaller',
  'Manager',
  'Cashier',
  'Supervisor',
  'Helper',
  'Staff'
];

function buildUniqueOptions(primaryValues, fallbackValues) {
  const seen = new Map();
  for (const val of [...primaryValues, ...fallbackValues]) {
    const clean = String(val || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) seen.set(key, clean);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

export default function AddEmployeeModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { currentOrgKey, addEmployee, shifts, orgBranches, activeDepartments, allRosterEmployees } = useOrgStore();
  const { setProvisionedUsers } = useAuth();

  const departmentOptions = useMemo(() => {
    const fromDepts = (activeDepartments || []).map(d => d.name);
    const fromEmps = (allRosterEmployees || []).map(e => e._deptName || e.dept);
    return buildUniqueOptions([...fromDepts, ...fromEmps], DEFAULT_DEPARTMENTS);
  }, [activeDepartments, allRosterEmployees]);

  const designationOptions = useMemo(() => {
    const fromEmps = (allRosterEmployees || []).map(e => e.desig);
    return buildUniqueOptions(fromEmps, DEFAULT_DESIGNATIONS);
  }, [allRosterEmployees]);

  const defaultShift = (shifts || []).find(s => s.is_default) || (shifts || [])[0];
  const activeShifts = (shifts || []).filter(s => s.is_active);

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
    provisionImmediately: true,
    isDynamicShift: false,
    assignedShiftId: defaultShift?.shift_id || 'shift_general',
    assignedShifts: [{ shiftId: defaultShift?.shift_id || 'shift_general', isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }]
  };

  const [formData, setFormData] = useState(initialForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [customDeptMode, setCustomDeptMode] = useState(false);
  const [customDesigMode, setCustomDesigMode] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const defId = defaultShift?.shift_id || 'shift_general';
      setFormData({
        ...initialForm,
        assignedShiftId: defId,
        assignedShifts: [{ shiftId: defId, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }]
      });
      setFieldErrors({});
      setFormError('');
      setCustomDeptMode(false);
      setCustomDesigMode(false);
    }
  }, [isOpen, defaultShift]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const cleanName = formData.name.trim();
    const cleanPhone = formData.phone.replace(/\D/g, '');
    const cleanPunch = formData.punch.trim();
    const errors = {};

    if (!cleanName || cleanName.length < 2) {
      errors.name = 'Please enter staff full name (at least 2 characters).';
    }
    if (!cleanPhone || cleanPhone.length !== 10) {
      errors.phone = 'Please enter a valid 10-digit mobile number.';
    }
    if (formData.doj && Number.isNaN(Date.parse(formData.doj))) {
      errors.doj = 'Please enter a valid date of joining.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Please correct the highlighted fields before submitting.');
      toast('Please complete all required fields.', 'warning');
      return;
    }

    setFieldErrors({});
    setFormError('');
    setSubmitting(true);
    try {
      const punchId = formData.punch.trim() || String(Math.floor(100 + Math.random() * 900));
      const cleanDept = formData.dept.trim() || 'Service Workshop';
      const cleanDesig = formData.desig.trim() || 'Staff';
      const cleanLoc = formData.loc || 'Pune Main';

      const assignedList = Array.isArray(formData.assignedShifts) && formData.assignedShifts.length > 0
        ? formData.assignedShifts
        : [{ shiftId: defaultShift?.shift_id || 'shift_general', isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }];
      const primaryAssign = assignedList.find(a => a.isPrimary) || assignedList[0];
      const chosenShift = (shifts || []).find(s => s.shift_id === primaryAssign.shiftId) || defaultShift;
      const shiftStr = chosenShift ? `${chosenShift.start_time} - ${chosenShift.end_time}` : '09:30 - 18:30';

      const newEmp = {
        punc: punchId,
        empKey: `punc_${punchId}`,
        name: cleanName,
        desig: cleanDesig,
        loc: cleanLoc,
        deptName: cleanDept,
        phone: cleanPhone,
        doj: formData.doj || new Date().toISOString().slice(0, 10),
        shift: shiftStr,
        isDynamicShift: true,
        assignedShiftId: chosenShift?.shift_id || 'shift_general',
        assignedShifts: assignedList,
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
          const msg = res.message || res.error || 'Failed to save employee to database.';
          setFormError(msg);
          toast(msg, res.status === 409 ? 'warning' : 'error');
          setSubmitting(false);
          return;
        }
      }

      if (newUser && setProvisionedUsers) {
        setProvisionedUsers(prev => [newUser, ...(prev || [])]);
      }

      toast(`Employee "${cleanName}" created successfully (Punch #${punchId}).`, 'success');
      closeModal();
    } catch (err) {
      const msg = err?.message || 'Error saving employee. Please try again.';
      setFormError(msg);
      toast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      id="modal-add-employee"
      style={{ zIndex: 9999, padding: '16px' }}
      className="fixed inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) closeModal();
      }}
    >
      <div
        style={{
          width: 'min(640px, calc(100vw - 24px))',
          maxHeight: '90dvh',
          backgroundColor: '#FFFFFF',
          border: '1px solid #FECACA',
          borderTop: '4px solid #DC2626',
          borderRadius: '20px',
          boxShadow: '0 25px 60px -15px rgba(220, 38, 38, 0.24), 0 10px 30px -10px rgba(15, 23, 42, 0.14)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
        className="transform transition-all animate-popover"
      >
        {/* Header */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            borderBottom: '1px solid #FEE2E2',
            padding: '18px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 6px 16px -4px rgba(220, 38, 38, 0.38)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <i className="fa-solid fa-user-plus text-base"></i>
            </div>
            <div>
              <h3 style={{ color: '#0F172A', fontSize: '16px', fontWeight: 800, margin: 0, lineHeight: 1.25 }}>
                Add New Employee &amp; Provision User
              </h3>
              <p style={{ color: '#64748B', fontSize: '12px', fontWeight: 500, margin: '3px 0 0 0' }}>
                Create staff profile, shift schedule &amp; login access
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            disabled={submitting}
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '10px',
              color: '#991B1B',
              border: '1px solid #FECACA',
              backgroundColor: '#FFF5F5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0
            }}
            aria-label="Close modal"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Body Form */}
        <form
          onSubmit={handleSubmit}
          style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, overflow: 'hidden' }}
        >
          <div
            style={{
              backgroundColor: '#FFFBFB',
              padding: '20px 24px',
              overflowY: 'auto',
              flex: '1 1 auto',
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
            className="custom-scrollbar"
          >
            {formError && (
              <div
                role="alert"
                style={{
                  backgroundColor: '#FEF2F2',
                  border: '1px solid #FECACA',
                  borderLeft: '4px solid #DC2626',
                  color: '#991B1B',
                  borderRadius: '10px',
                  padding: '10px 12px',
                  fontSize: '12px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}
              >
                <i className="fa-solid fa-circle-exclamation" style={{ color: '#DC2626' }}></i>
                <span>{formError}</span>
              </div>
            )}

            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #FEE2E2',
                borderRadius: '16px',
                padding: '18px',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '14px 16px'
              }}
            >
            {/* ROW 1: Full Name & Mobile */}
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#1E293B', marginBottom: '6px' }}>
                Full Name <span style={{ color: '#DC2626' }}>*</span>
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => {
                  setFormData(prev => ({ ...prev, name: e.target.value }));
                  if (fieldErrors.name) setFieldErrors(prev => ({ ...prev, name: '' }));
                }}
                placeholder="e.g. Ramesh Kulkarni"
                style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: `1.5px solid ${fieldErrors.name ? '#DC2626' : '#E2E8F0'}`, fontSize: '13px', color: '#0F172A' }}
                className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
              />
              {fieldErrors.name && (
                <p style={{ marginTop: '4px', fontSize: '11px', fontWeight: 600, color: '#DC2626' }}>{fieldErrors.name}</p>
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#1E293B', marginBottom: '6px' }}>
                Mobile Number (Login ID) <span style={{ color: '#DC2626' }}>*</span>
              </label>
              <input
                type="tel"
                required
                maxLength={10}
                value={formData.phone}
                onChange={(e) => {
                  setFormData(prev => ({ ...prev, phone: e.target.value }));
                  if (fieldErrors.phone) setFieldErrors(prev => ({ ...prev, phone: '' }));
                }}
                placeholder="e.g. 9822123456"
                style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: `1.5px solid ${fieldErrors.phone ? '#DC2626' : '#E2E8F0'}`, fontSize: '13px', color: '#0F172A', fontFamily: 'monospace' }}
                className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
              />
              {fieldErrors.phone && (
                <p style={{ marginTop: '4px', fontSize: '11px', fontWeight: 600, color: '#DC2626' }}>{fieldErrors.phone}</p>
              )}
            </div>

            {/* ROW 2: User Role / Group & Facility / Location */}
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#1E293B', marginBottom: '6px' }}>
                User Role / Group <span style={{ color: '#DC2626' }}>*</span>
              </label>
              <select
                value={formData.role}
                onChange={(e) => setFormData(prev => ({ ...prev, role: e.target.value }))}
                style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', fontSize: '13px', color: '#0F172A', cursor: 'pointer' }}
                className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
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
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#1E293B', marginBottom: '6px' }}>
                Facility / Location <span style={{ color: '#DC2626' }}>*</span>
              </label>
              <select
                value={formData.loc}
                onChange={(e) => setFormData(prev => ({ ...prev, loc: e.target.value }))}
                style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', fontSize: '13px', color: '#0F172A', cursor: 'pointer' }}
                className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
              >
                {(orgBranches || []).map(b => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>

            {/* ROW 3: Department & Designation */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#1E293B' }}>
                  Department
                </label>
                {customDeptMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomDeptMode(false);
                      setFormData(prev => ({ ...prev, dept: '' }));
                    }}
                    style={{ fontSize: '11px', fontWeight: 700, color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                  >
                    Use dropdown
                  </button>
                )}
              </div>
              {customDeptMode ? (
                <input
                  type="text"
                  value={formData.dept}
                  onChange={(e) => setFormData(prev => ({ ...prev, dept: e.target.value }))}
                  placeholder="Enter custom department"
                  autoFocus
                  style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', fontSize: '13px', color: '#0F172A' }}
                  className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
                />
              ) : (
                <select
                  value={formData.dept}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') {
                      setCustomDeptMode(true);
                      setFormData(prev => ({ ...prev, dept: '' }));
                    } else {
                      setFormData(prev => ({ ...prev, dept: val }));
                    }
                  }}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', fontSize: '13px', color: '#0F172A', cursor: 'pointer' }}
                  className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
                >
                  <option value="">Select Department</option>
                  {departmentOptions.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                  <option value="__custom__">+ Other (Custom)...</option>
                </select>
              )}
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#1E293B' }}>
                  Designation
                </label>
                {customDesigMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomDesigMode(false);
                      setFormData(prev => ({ ...prev, desig: '' }));
                    }}
                    style={{ fontSize: '11px', fontWeight: 700, color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                  >
                    Use dropdown
                  </button>
                )}
              </div>
              {customDesigMode ? (
                <input
                  type="text"
                  value={formData.desig}
                  onChange={(e) => setFormData(prev => ({ ...prev, desig: e.target.value }))}
                  placeholder="Enter custom designation"
                  autoFocus
                  style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', fontSize: '13px', color: '#0F172A' }}
                  className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
                />
              ) : (
                <select
                  value={formData.desig}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') {
                      setCustomDesigMode(true);
                      setFormData(prev => ({ ...prev, desig: '' }));
                    } else {
                      setFormData(prev => ({ ...prev, desig: val }));
                    }
                  }}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', fontSize: '13px', color: '#0F172A', cursor: 'pointer' }}
                  className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
                >
                  <option value="">Select Designation</option>
                  {designationOptions.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                  <option value="__custom__">+ Other (Custom)...</option>
                </select>
              )}
            </div>

            {/* ROW 4: Punch ID / Code & Date of Joining */}
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#1E293B', marginBottom: '6px' }}>
                Punch ID / Code
              </label>
              <input
                type="text"
                value={formData.punch}
                onChange={(e) => setFormData(prev => ({ ...prev, punch: e.target.value }))}
                placeholder="e.g. 167"
                style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', fontSize: '13px', color: '#0F172A', fontFamily: 'monospace' }}
                className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#1E293B', marginBottom: '6px' }}>
                Date of Joining
              </label>
              <input
                type="date"
                value={formData.doj}
                onChange={(e) => setFormData(prev => ({ ...prev, doj: e.target.value }))}
                style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', fontSize: '13px', color: '#0F172A', cursor: 'pointer' }}
                className="focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
              />
            </div>
          </div>

          {/* Shift Division Multi-Shift Assignment (Up to 3 Shifts) */}
          <div
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA', borderRadius: '16px', padding: '16px' }}
          >
            <MultiShiftSelector
              value={formData.assignedShifts}
              onChange={(nextShifts) => {
                const primary = nextShifts.find(a => a.isPrimary) || nextShifts[0];
                setFormData(prev => ({
                  ...prev,
                  isDynamicShift: true,
                  assignedShiftId: primary?.shiftId || prev.assignedShiftId,
                  assignedShifts: nextShifts
                }));
              }}
              shifts={shifts}
              disabled={submitting}
              hideDays={true}
            />
          </div>

          {/* Provisioning Callout Card */}
          <div
            style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '16px', padding: '14px 16px' }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }} className="select-none">
              <input
                type="checkbox"
                checked={formData.provisionImmediately}
                onChange={(e) => setFormData(prev => ({ ...prev, provisionImmediately: e.target.checked }))}
                className="w-4 h-4 accent-red-600 cursor-pointer"
              />
              <span style={{ color: '#991B1B', fontSize: '13px', fontWeight: 700 }}>
                Provision Account Immediately
              </span>
            </label>
            <p style={{ color: '#7F1D1D', fontSize: '12px', margin: '6px 0 0 26px', lineHeight: 1.45 }}>
              Default password is phone number. Password change enforced on first login.
            </p>
          </div>
          </div>

          {/* Fixed / Pinned Sticky Footer Actions */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              borderTop: '1px solid #FEE2E2',
              padding: '14px 24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: '12px',
              flexShrink: 0
            }}
          >
            <button
              type="button"
              onClick={closeModal}
              disabled={submitting}
              style={{
                backgroundColor: '#FFFFFF',
                color: '#7F1D1D',
                border: '1.5px solid #FECACA',
                padding: '9px 18px',
                borderRadius: '10px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
              className="hover:bg-red-50 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              id="btn-save-new-employee"
              disabled={submitting}
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 55%, #B91C1C 100%)',
                color: '#FFFFFF',
                border: 'none',
                padding: '9px 22px',
                borderRadius: '10px',
                fontSize: '13px',
                fontWeight: 800,
                boxShadow: '0 8px 20px -4px rgba(220, 38, 38, 0.38)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                cursor: 'pointer'
              }}
              className="hover:opacity-95 active:scale-95 transition disabled:opacity-50"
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
