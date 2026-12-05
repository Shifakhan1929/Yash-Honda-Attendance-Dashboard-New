// Employee Master Edit Card Modal
// Matches AddEmployeeModal single-page compact Red & White inline-row layout
// Persists standard columns + extra_meta JSONB to PostgreSQL via OrgStoreContext -> PUT /api/employees

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useRules } from '../../context/RulesContext';
import { DEALERSHIP_LOCATIONS } from '../../utils/constants';
import { getEmployeeKey } from '../../utils/dateHelpers';
import { resetUserPassword } from '../../api/apiClient';
import MultiLocationDropdown from './MultiLocationDropdown';

const ROLE_OPTIONS = [
  { value: 'Employee', label: 'Employee' },
  { value: 'Manager', label: 'Manager' },
  { value: 'Admin', label: 'Admin' }
];

const RELATION_OPTIONS = [
  'Spouse',
  'Father',
  'Mother',
  'Brother',
  'Sister',
  'Son',
  'Daughter',
  'Friend',
  'Other'
];

const PROOF_TYPE_OPTIONS = [
  'Aadhaar Card',
  'PAN Card',
  'Driving License',
  'Passport',
  'Voter ID',
  'Other'
];

const BANK_ACCOUNT_TYPES = ['Savings', 'Current'];
const MAX_UPLOAD_BYTES = 1.5 * 1024 * 1024;

function getDobMonthLabel(dobStr) {
  if (!dobStr) return '';
  const d = new Date(dobStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { month: 'long' });
}

function YesNoPill({ value, onChange, disabled = false }) {
  return (
    <div className="inline-flex rounded-md p-0.5 border border-slate-200 bg-slate-100 shrink-0" role="group">
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(true)}
        style={
          value
            ? { backgroundColor: '#1E293B', color: '#FFFFFF', border: '1px solid #0F172A' }
            : { backgroundColor: 'transparent', color: '#64748B', border: '1px solid transparent' }
        }
        className="px-2 py-0.5 text-[10.5px] font-semibold rounded transition cursor-pointer"
      >
        Yes
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(false)}
        style={
          !value
            ? { backgroundColor: '#FFFFFF', color: '#334155', border: '1px solid #CBD5E1' }
            : { backgroundColor: 'transparent', color: '#64748B', border: '1px solid transparent' }
        }
        className="px-2 py-0.5 text-[10.5px] font-semibold rounded transition cursor-pointer"
      >
        No
      </button>
    </div>
  );
}

function InlineCell({ label, required = false, error = '', className = '', children }) {
  return (
    <div className={`flex flex-col justify-center ${className}`}>
      <div
        className={`flex items-center gap-1.5 px-2 py-0.5 rounded-md border transition-colors ${error ? 'border-red-500 bg-red-50/40 ring-1 ring-red-200' : 'border-slate-200 bg-white focus-within:border-slate-400'
          }`}
      >
        <span className="text-[10px] font-bold uppercase tracking-tight text-slate-600 whitespace-nowrap shrink-0">
          {label}{required && <span className="text-red-600 ml-0.5">*</span>}
        </span>
        <div className="flex-1 min-w-0 flex items-center gap-1 border-l border-slate-200 pl-1.5">{children}</div>
      </div>
      {error && <span className="text-[9.5px] text-red-600 font-semibold px-0.5 mt-0.5 leading-tight">{error}</span>}
    </div>
  );
}

function CompactFileUpload({ fileObj, onSelect, onClear, onPreview, accept = 'image/*,.pdf', placeholder = 'Upload' }) {
  const inputRef = useRef(null);
  return (
    <div className="flex items-center gap-1 min-w-0 w-full">
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onSelect(f);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="h-6 px-2 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[10px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
      >
        <i className="fa-solid fa-upload text-[9px]"></i>
        <span>{fileObj ? 'Change' : placeholder}</span>
      </button>
      {fileObj ? (
        <>
          <span className="text-[10px] text-slate-700 truncate flex-1 min-w-0" title={fileObj.name}>
            {fileObj.name}
          </span>
          <button
            type="button"
            onClick={() => onPreview(fileObj)}
            className="h-6 px-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold shrink-0 cursor-pointer"
            title="View uploaded file"
          >
            View
          </button>
          <button
            type="button"
            onClick={onClear}
            className="h-6 w-5 rounded-md border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center justify-center shrink-0 cursor-pointer"
            title="Remove file"
          >
            <i className="fa-solid fa-xmark text-[9px]"></i>
          </button>
        </>
      ) : (
        <span className="text-[9.5px] text-slate-400 truncate">No file</span>
      )}
    </div>
  );
}

const inlineInputCls =
  'w-full h-6 px-1 bg-transparent text-[11px] font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none';

export default function StaffOverrideEditModal() {
  const { activeModal, closeModal, toast } = useModal();
  const {
    updateEmployeeMaster,
    deleteEmployeeMaster,
    shifts,
    definedDepartments,
    definedDesignations,
    reloadDefinedDeptsAndDesigs,
    reloadShifts,
    orgBranches,
    currentOrgKey
  } = useOrgStore();
  const { currentUser, canDelete, provisionedUsers } = useAuth();

  const userRole = String(currentUser?.role || 'Employee').trim().toLowerCase();
  const canEditPassword = ['owner', 'ceo', 'admin', 'super_admin'].includes(userRole);
  const canDeleteEmployee = Boolean(canDelete || ['owner', 'ceo', 'super_admin'].includes(userRole));

  const { rules } = useRules();
  const emp = activeModal?.payload?.employee;
  const activeShifts = useMemo(() => {
    const base = (shifts || []).filter(s => s.is_active !== false);
    const existingIds = new Set(base.map(s => s.shift_id));
    const deptShifts = (rules && rules.departmentShifts && typeof rules.departmentShifts === 'object')
      ? rules.departmentShifts
      : {};
    const merged = [...base];
    for (const [deptName, ds] of Object.entries(deptShifts)) {
      const sTime = String(ds?.shiftStartTime || '').trim().slice(0, 5);
      const eTime = String(ds?.shiftEndTime || '').trim().slice(0, 5);
      if (!sTime || !eTime) continue;
      const slug = String(deptName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const specId = `dept_special_${slug || 'custom'}`;
      if (!existingIds.has(specId)) {
        merged.push({
          shift_id: specId,
          name: `${deptName} Special Shift`,
          start_time: sTime,
          end_time: eTime,
          is_active: true,
          is_default: false,
          config: { isDepartmentSpecial: true, targetDepartment: deptName }
        });
      }
    }
    return merged;
  }, [shifts, rules]);
  const defaultShift = useMemo(
    () => (shifts || []).find(s => s.is_default) || activeShifts[0] || { shift_id: 'shift_general', name: 'General Shift', start_time: '09:30', end_time: '18:30' },
    [shifts, activeShifts]
  );

  const isModalOpen = (
    activeModal?.id === 'staffOverrideEditModal' ||
    activeModal?.id === 'staffOverrideModal' ||
    activeModal?.id === 'staffOverride'
  ) && Boolean(emp);

  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [previewDoc, setPreviewDoc] = useState(null);
  const [passwordActionMode, setPasswordActionMode] = useState('keep'); // 'keep' | 'default' | 'custom'
  const [customPasswordInput, setCustomPasswordInput] = useState('');
  // Role as it was when the modal opened. The role is only submitted to the API when the
  // dropdown actually changed, so saving a shift/phone/salary edit can never demote an
  // Admin account back to Employee.
  const [initialRole, setInitialRole] = useState('Employee');

  useEffect(() => {
    if (!emp || !isModalOpen) {
      setForm(null);
      return;
    }
    if (reloadDefinedDeptsAndDesigs) reloadDefinedDeptsAndDesigs();
    if (reloadShifts) reloadShifts();

    const meta = emp.extra_meta || emp.extraMeta || {};
    const isTerminated = Boolean(emp.terminated || emp.isTerminated || meta.terminated || String(meta.status || '').toLowerCase() === 'inactive');
    const docs = meta.documents || {};
    const stat = meta.statutory || {};
    const fac = meta.facilities || {};
    const ins = meta.insurance || {};
    const bank = meta.bankDetails || {};
    const salAcc = meta.salaryAccount || {};

    const empKeyTarget = getEmployeeKey(emp);
    const linkedUser = (provisionedUsers || []).find(u =>
      (empKeyTarget && (u.empKey === empKeyTarget || u.emp_key === empKeyTarget)) ||
      (emp.phone && u.phone === emp.phone)
    );
    // Prefer the role the server resolved from provisioned_users (served on the roster by
    // /api/state). The local provisionedUsers cache is only a fallback, because it can be
    // stale demo data and used to show a real Admin as "Employee".
    const resolvedRole = emp.role || emp.role_key || linkedUser?.role || linkedUser?.role_key || 'Employee';
    setInitialRole(String(resolvedRole).trim());

    setForm({
      name: emp.name || '',
      dob: emp.dob || '',
      doj: emp.doj || '',
      phone: emp.phone || '',
      anniversaryDate: meta.anniversaryDate || '',
      role: resolvedRole,
      emeContact: emp.emeContact || emp.eme_contact || '',
      emePerson: emp.emePerson || emp.eme_person || 'Spouse',
      punch: emp.punc || emp.sl || '',
      proofType: docs.proofType || 'Aadhaar Card',
      proofFile: docs.proofFile || null,
      loc: emp.loc || 'Bigwing',
      deptName: (() => {
        const rawDept = String(emp.dept_name || emp.deptName || emp._deptName || emp.dept || '').trim();
        if (!rawDept || /^(unassigned|general|none|n\/a|-)$/i.test(rawDept)) return '';
        const matched = (definedDepartments || []).find(d => String(d || '').trim().toLowerCase() === rawDept.toLowerCase());
        return matched || rawDept;
      })(),
      deptId: emp.dept_id || emp.deptId || '',
      desig: (() => {
        const rawDesig = String(emp.desig || '').trim();
        if (!rawDesig) return '';
        const matched = (definedDesignations || []).find(d => String(d || '').trim().toLowerCase() === rawDesig.toLowerCase());
        return matched || rawDesig;
      })(),
      assignedShifts: (() => {
        const validIds = new Set((activeShifts || []).map(s => s.shift_id));
        const rawList = Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 0
          ? emp.assignedShifts
          : [{
            shiftId: emp.assignedShiftId || emp.assigned_shift_id || defaultShift.shift_id,
            isPrimary: true,
            applicableDays: [0, 1, 2, 3, 4, 5, 6]
          }];
        return rawList.map((as, idx) => {
          const sid = typeof as === 'string' ? as : (as.shiftId || as.shift_id);
          const resolvedId = (validIds.size === 0 || validIds.has(sid)) ? sid : defaultShift.shift_id;
          return {
            shiftId: resolvedId,
            isPrimary: Boolean(as?.isPrimary ?? as?.is_primary ?? (idx === 0)),
            applicableDays: Array.isArray(as?.applicableDays)
              ? as.applicableDays
              : (Array.isArray(as?.applicable_days) ? as.applicable_days : [0, 1, 2, 3, 4, 5, 6])
          };
        });
      })(),
      esicEnabled: Boolean(stat.esicEnabled),
      esicNumber: stat.esicNumber || '',
      pfEnabled: Boolean(stat.pfEnabled),
      pfNumber: stat.pfNumber || '',
      globalFacility: Boolean(fac.global),
      uniformsEnabled: Boolean(fac.uniforms),
      uniformIssueDate: fac.uniformIssueDate || '',
      overtimeEnabled: Boolean(fac.overtime),
      groupPersonalAccident: Boolean(ins.groupPersonalAccident),
      accidentInsuranceDate: ins.date || '',
      bankAccountType: bank.accountType || 'Savings',
      bankName: bank.bankName || '',
      bankAccountNumber: bank.accountNumber || '',
      bankIfsc: bank.ifscCode || '',
      bankDocument: bank.document || null,
      salaryAccountEnabled: Boolean(salAcc.enabled),
      salaryAccountNumber: salAcc.accountNumber || '',
      salaryAccountIfsc: salAcc.ifscCode || '',
      salaryAccountDocument: salAcc.document || null,
      isActive: !isTerminated,
      leftDate: meta.leftDate || meta.terminationDate || emp.terminationDate || '',
      leftReason: meta.leftReason || meta.auditNotes || emp.auditNotes || ''
    });
    setPasswordActionMode('keep');
    setCustomPasswordInput('');
    setErrorMsg('');
    setPreviewDoc(null);
  }, [emp, isModalOpen, defaultShift.shift_id]);

  // Keep deptName & desig aligned with exact option casing if definedDepartments/definedDesignations reload
  useEffect(() => {
    if (!isModalOpen) return;
    setForm(prev => {
      if (!prev) return prev;
      let changed = false;
      let nextDept = prev.deptName;
      let nextDesig = prev.desig;
      if (prev.deptName && Array.isArray(definedDepartments) && definedDepartments.length > 0) {
        const m = definedDepartments.find(d => String(d || '').trim().toLowerCase() === String(prev.deptName).trim().toLowerCase());
        if (m && m !== prev.deptName) {
          nextDept = m;
          changed = true;
        }
      }
      if (prev.desig && Array.isArray(definedDesignations) && definedDesignations.length > 0) {
        const m = definedDesignations.find(d => String(d || '').trim().toLowerCase() === String(prev.desig).trim().toLowerCase());
        if (m && m !== prev.desig) {
          nextDesig = m;
          changed = true;
        }
      }
      return changed ? { ...prev, deptName: nextDept, desig: nextDesig } : prev;
    });
  }, [isModalOpen, definedDepartments, definedDesignations]);

  const departmentOptions = useMemo(() => {
    const list = Array.isArray(definedDepartments) ? [...definedDepartments] : [];
    const cur = String(form?.deptName || '').trim();
    if (cur && !list.some(d => String(d || '').trim().toLowerCase() === cur.toLowerCase())) {
      list.unshift(cur);
    }
    return list;
  }, [definedDepartments, form?.deptName]);

  const designationOptions = useMemo(() => {
    const list = Array.isArray(definedDesignations) ? [...definedDesignations] : [];
    const cur = String(form?.desig || '').trim();
    if (cur && !list.some(d => String(d || '').trim().toLowerCase() === cur.toLowerCase())) {
      list.unshift(cur);
    }
    return list;
  }, [definedDesignations, form?.desig]);

  const locationOptions = useMemo(() => {
    const list = (orgBranches || [])
      .map(b => (typeof b === 'string' ? b : (b?.name || b?.loc || b?.branchName)))
      .filter(Boolean);
    const set = new Set(list);
    if (form?.loc && form.loc !== 'ALL') {
      String(form.loc).split(',').map(s => s.trim()).filter(Boolean).forEach(s => set.add(s));
    }
    return Array.from(set);
  }, [orgBranches, form?.loc]);

  if (!isModalOpen || !form) return null;

  const parseShiftCfg = (s) => {
    if (!s || !s.config) return {};
    if (typeof s.config === 'object') return s.config;
    try { return JSON.parse(s.config); } catch { return {}; }
  };

  const isShiftAllowedForDept = (s, deptVal) => {
    const sid = String(s?.shift_id || '');
    const cfg = parseShiftCfg(s);
    if (!sid.startsWith('dept_special_') && !cfg.isDepartmentSpecial) return true;
    const td = String(cfg.targetDepartment || s?.name?.replace(/\s*Special Shift$/i, '') || '').trim().toLowerCase();
    return td && String(deptVal || '').trim().toLowerCase() === td;
  };

  const setField = (key, val) => setForm(prev => {
    const next = { ...prev, [key]: val };
    if (key === 'deptName' && Array.isArray(prev.assignedShifts)) {
      const fallbackId = (shifts || []).find(s => isShiftAllowedForDept(s, val))?.shift_id || defaultShift.shift_id;
      next.assignedShifts = prev.assignedShifts.map(a => {
        const sObj = (shifts || []).find(s => s.shift_id === a.shiftId);
        return (sObj && !isShiftAllowedForDept(sObj, val)) ? { ...a, shiftId: fallbackId } : a;
      });
    }
    return next;
  });

  const handleFileRead = (fieldKey, file) => {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast(`"${file.name}" exceeds 1.5 MB limit.`, 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setField(fieldKey, {
        name: file.name,
        type: file.type || 'application/octet-stream',
        size: file.size,
        dataUrl: String(reader.result || '')
      });
    };
    reader.onerror = () => toast('Failed to read file.', 'error');
    reader.readAsDataURL(file);
  };

  const handleToggleShift = (shiftId) => {
    setForm(prev => {
      const current = Array.isArray(prev.assignedShifts) ? prev.assignedShifts : [];
      const exists = current.some(s => s.shiftId === shiftId);
      let next;
      if (exists) {
        if (current.length <= 1) return prev;
        next = current.filter(s => s.shiftId !== shiftId);
        if (!next.some(a => a.isPrimary)) next[0] = { ...next[0], isPrimary: true };
      } else {
        if (current.length >= 3) {
          toast('Maximum 3 shifts allowed per employee.', 'warning');
          return prev;
        }
        next = [...current, { shiftId, isPrimary: current.length === 0, applicableDays: [0, 1, 2, 3, 4, 5, 6] }];
      }
      return { ...prev, assignedShifts: next };
    });
  };

  const handleSetPrimaryShift = (shiftId) => {
    setForm(prev => ({
      ...prev,
      assignedShifts: (prev.assignedShifts || []).map(s => ({ ...s, isPrimary: s.shiftId === shiftId }))
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;

    const cleanName = form.name.trim();
    const cleanPhone = form.phone.replace(/\D/g, '');
    if (!cleanName || cleanName.length < 2) {
      setErrorMsg('Employee name is required (min 2 characters).');
      return;
    }
    if (cleanPhone && cleanPhone.length !== 10) {
      setErrorMsg('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (!form.dob || Number.isNaN(Date.parse(form.dob))) {
      setErrorMsg('Date of Birth (DOB) is required.');
      return;
    }
    if (!form.punch || !String(form.punch).trim()) {
      setErrorMsg('Punch ID is required.');
      return;
    }
    if (!form.deptName || !String(form.deptName).trim()) {
      setErrorMsg('Department is required.');
      return;
    }
    if (!form.desig || !String(form.desig).trim()) {
      setErrorMsg('Designation is required.');
      return;
    }
    if (!Array.isArray(form.assignedShifts) || form.assignedShifts.length === 0 || !form.assignedShifts[0]?.shiftId) {
      setErrorMsg('At least 1 shift must be assigned.');
      return;
    }
    if (!form.isActive && !form.leftDate) {
      setErrorMsg('Left Date is required when employee is Inactive.');
      return;
    }
    if (passwordActionMode === 'custom' && customPasswordInput.trim().length < 4) {
      setErrorMsg('Custom password must be at least 4 characters.');
      return;
    }

    const validShiftIds = new Set((activeShifts || []).map(s => s.shift_id));
    const rawAssignedList = Array.isArray(form.assignedShifts) && form.assignedShifts.length > 0
      ? form.assignedShifts
      : [{ shiftId: defaultShift.shift_id, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }];
    const assignedList = rawAssignedList.map(a => ({
      ...a,
      shiftId: (validShiftIds.size === 0 || validShiftIds.has(a.shiftId)) ? a.shiftId : defaultShift.shift_id
    }));
    const primaryAssign = assignedList.find(a => a.isPrimary) || assignedList[0];
    const chosenShift = (activeShifts || []).find(s => s.shift_id === primaryAssign.shiftId) || defaultShift;
    const shiftStr = chosenShift ? `${chosenShift.start_time} - ${chosenShift.end_time}` : (emp.shift || '09:30 - 18:30');

    const terminated = !form.isActive;
    const terminationType = terminated ? (form.leftDate ? 'specific_date' : 'full_month') : 'active';
    const extraMeta = {
      ...(emp.extra_meta || emp.extraMeta || {}),
      anniversaryDate: form.anniversaryDate || '',
      documents: {
        proofType: form.proofType || '',
        proofFile: form.proofFile || null
      },
      statutory: {
        esicEnabled: Boolean(form.esicEnabled),
        esicNumber: form.esicEnabled ? form.esicNumber.trim() : '',
        pfEnabled: Boolean(form.pfEnabled),
        pfNumber: form.pfEnabled ? form.pfNumber.trim() : ''
      },
      facilities: {
        global: Boolean(form.globalFacility),
        uniforms: Boolean(form.uniformsEnabled),
        uniformIssueDate: form.uniformsEnabled ? (form.uniformIssueDate || '') : '',
        overtime: Boolean(form.overtimeEnabled)
      },
      insurance: {
        groupPersonalAccident: Boolean(form.groupPersonalAccident),
        date: form.groupPersonalAccident ? (form.accidentInsuranceDate || '') : ''
      },
      bankDetails: {
        accountType: form.bankAccountType || 'Savings',
        bankName: form.bankName.trim(),
        accountNumber: form.bankAccountNumber.trim(),
        ifscCode: form.bankIfsc.trim().toUpperCase(),
        document: form.bankDocument || null
      },
      salaryAccount: {
        enabled: Boolean(form.salaryAccountEnabled),
        document: form.salaryAccountEnabled ? (form.salaryAccountDocument || null) : null,
        accountNumber: form.salaryAccountEnabled ? form.salaryAccountNumber.trim() : '',
        ifscCode: form.salaryAccountEnabled ? form.salaryAccountIfsc.trim().toUpperCase() : ''
      },
      status: terminated ? 'inactive' : 'active',
      terminated,
      terminationType,
      terminationDate: terminated ? (form.leftDate || '') : '',
      leftDate: terminated ? (form.leftDate || '') : '',
      leftReason: terminated ? form.leftReason.trim() : '',
      auditNotes: terminated ? form.leftReason.trim() : ''
    };
    delete extraMeta.dept;
    delete extraMeta.deptName;
    delete extraMeta.dept_name;

    // Only send `role` when the operator actually changed it, and flag it explicitly so the
    // backend never treats an unrelated master-data edit as a role change.
    // Permanent Admin Lock: an Admin cannot be changed to Employee or Manager via edit.
    const isPermanentAdmin = String(initialRole || '').trim().toLowerCase() === 'admin';
    const roleChanged = !isPermanentAdmin && String(form.role || '').trim().toLowerCase() !== String(initialRole || '').trim().toLowerCase();
    if (roleChanged && cleanPhone.length < 10) {
      setErrorMsg('A valid 10-digit mobile number is required to promote or change account role.');
      return;
    }

    const payload = {
      name: cleanName,
      punch: form.punch ? form.punch.trim() : undefined,
      punc: form.punch ? form.punch.trim() : undefined,
      deptId: form.deptName.trim()
        ? ('dept-' + form.deptName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
        : (form.deptId || undefined),
      deptName: form.deptName.trim(),
      desig: form.desig.trim(),
      loc: form.loc,
      doj: form.doj.trim(),
      dob: form.dob.trim(),
      dobMonth: getDobMonthLabel(form.dob),
      phone: cleanPhone,
      emePerson: form.emePerson.trim(),
      emeContact: form.emeContact.replace(/\D/g, '').slice(0, 10),
      ...(roleChanged ? { role: form.role, roleChanged: true } : {}),
      shift: shiftStr,
      isDynamicShift: true,
      assignedShiftId: chosenShift?.shift_id || 'shift_general',
      assignedShifts: assignedList,
      terminated,
      terminationType,
      terminationDate: terminated ? (form.leftDate || '') : '',
      status: terminated ? 'inactive' : 'active',
      auditNotes: terminated ? form.leftReason.trim() : '',
      extraMeta
    };

    setSaving(true);
    setErrorMsg('');
    try {
      const empKey = getEmployeeKey(emp);
      const res = await updateEmployeeMaster(empKey, payload);
      if (res && res.ok === false) {
        setErrorMsg(res.error || 'Failed to update employee in database.');
        setSaving(false);
        return;
      }

      if (canEditPassword && passwordActionMode !== 'keep' && cleanPhone) {
        await resetUserPassword({
          targetPhone: cleanPhone,
          targetEmpKey: empKey,
          targetName: cleanName,
          newPassword: passwordActionMode === 'custom' ? customPasswordInput.trim() : undefined,
          orgKey: currentOrgKey || 'yashhonda'
        });
      }

      toast(`Saved changes for ${cleanName}`, 'success');
      closeModal();
    } catch (err) {
      setErrorMsg(err?.message || 'Error occurred while saving employee.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const msg = `Are you sure you want to delete employee "${emp.name}" (Punch #${emp.punc || '—'})?\n\nThis will permanently remove the employee from PostgreSQL.`;
    if (!window.confirm(msg)) return;
    setSaving(true);
    try {
      const empKey = getEmployeeKey(emp);
      const res = await deleteEmployeeMaster(empKey);
      if (res && res.ok) {
        toast(`Employee "${emp.name}" deleted.`, 'success');
        closeModal();
      } else {
        setErrorMsg(res?.error || 'Failed to delete employee.');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Error deleting employee.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      id="modal-staff-override-edit"
      style={{ zIndex: 9999 }}
      className="fixed inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-2 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) closeModal();
      }}
    >
      <div
        style={{ width: '97vw', maxWidth: '1440px', maxHeight: '95vh' }}
        className="bg-white border border-red-200 border-t-4 border-t-red-600 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Highlighted Master Employee Header */}
        <div
          className="px-5 py-3 border-b border-red-200 flex items-center justify-between shrink-0"
          style={{ background: 'linear-gradient(90deg, #FEF2F2 0%, #FFFFFF 100%)' }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-white text-sm shrink-0 shadow-sm"
              style={{ background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)' }}
            >
              <i className="fa-solid fa-user-pen"></i>
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg sm:text-xl font-black tracking-tight text-red-700 leading-tight">
                  Edit Employee Profile
                </h2>
                <span className="px-3 py-0.5 rounded-full text-xs font-extrabold bg-red-600 text-white shadow-2xs">
                  {form.name || emp.name}
                </span>
              </div>
              <p className="text-xs font-semibold text-slate-600">
                Update staff details, biometric punch ID, shifts &amp; password
              </p>
            </div>
          </div>
          <span className="text-xs font-mono font-bold text-red-700 bg-red-50 border border-red-200 px-3 py-1 rounded-full">
            Punch #{form.punch || '—'}
          </span>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSave} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2.5 space-y-2" style={{ backgroundColor: '#FFF8F8' }}>
            {errorMsg && (
              <div className="px-3 py-1.5 rounded-lg bg-red-50 border border-red-300 text-red-700 text-[11px] font-semibold flex items-center gap-2">
                <i className="fa-solid fa-circle-exclamation"></i>
                <span>{errorMsg}</span>
              </div>
            )}

            {/* ROW 1: NAME, DOB, DOJ, MOB NUM, DOA */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '6px' }}>
              <InlineCell label="Name" required>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setField('name', e.target.value)}
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="DOB" required>
                <input
                  type="date"
                  value={form.dob}
                  onChange={(e) => setField('dob', e.target.value)}
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="DOJ" required>
                <input
                  type="date"
                  value={form.doj}
                  onChange={(e) => setField('doj', e.target.value)}
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="Mob Num" required>
                <input
                  type="tel"
                  maxLength={10}
                  value={form.phone}
                  onChange={(e) => setField('phone', e.target.value.replace(/\D/g, '').slice(0, 10))}
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="Anniversary">
                <input
                  type="date"
                  value={form.anniversaryDate}
                  onChange={(e) => setField('anniversaryDate', e.target.value)}
                  className={inlineInputCls}
                />
              </InlineCell>
            </div>

            {/* ROW 2: TYPE, EMERGENCY, RELATION, PUNCH ID */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '6px' }}>
              <InlineCell label={String(initialRole || '').trim().toLowerCase() === 'admin' ? 'Type (Locked)' : 'Type'} required>
                <select
                  value={String(initialRole || '').trim().toLowerCase() === 'admin' ? 'Admin' : form.role}
                  onChange={(e) => {
                    if (String(initialRole || '').trim().toLowerCase() === 'admin') return;
                    setField('role', e.target.value);
                  }}
                  disabled={String(initialRole || '').trim().toLowerCase() === 'admin'}
                  title={String(initialRole || '').trim().toLowerCase() === 'admin' ? 'Admin role is permanent and cannot be changed to Employee or Manager (delete only).' : undefined}
                  className={`${inlineInputCls} ${String(initialRole || '').trim().toLowerCase() === 'admin' ? 'opacity-75 cursor-not-allowed' : ''}`}
                >
                  {ROLE_OPTIONS.map(r => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
              </InlineCell>
              <InlineCell label="Emergency">
                <input
                  type="tel"
                  maxLength={10}
                  value={form.emeContact}
                  onChange={(e) => setField('emeContact', e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="10-digit no."
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="Relation">
                <select
                  value={form.emePerson}
                  onChange={(e) => setField('emePerson', e.target.value)}
                  className={inlineInputCls}
                >
                  {RELATION_OPTIONS.map(rel => (
                    <option key={rel} value={rel}>{rel}</option>
                  ))}
                </select>
              </InlineCell>
              <InlineCell label="Punch ID" required>
                <input
                  type="text"
                  value={form.punch}
                  onChange={(e) => setField('punch', e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))}
                  placeholder="Punch ID"
                  className={inlineInputCls}
                />
              </InlineCell>
            </div>

            {/* ROW 3: PROOF TYPE, ADD PROOF, LOCATION, DEPT, DESIG */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '6px' }}>
              <InlineCell label="Proof Type">
                <select
                  value={form.proofType}
                  onChange={(e) => setField('proofType', e.target.value)}
                  className={inlineInputCls}
                >
                  {PROOF_TYPE_OPTIONS.map(pt => (
                    <option key={pt} value={pt}>{pt}</option>
                  ))}
                </select>
              </InlineCell>
              <InlineCell label="Add Proof">
                <CompactFileUpload
                  fileObj={form.proofFile}
                  onSelect={(f) => handleFileRead('proofFile', f)}
                  onClear={() => setField('proofFile', null)}
                  onPreview={(f) => setPreviewDoc({ title: `${form.proofType} Proof`, file: f })}
                />
              </InlineCell>
              <InlineCell label="Location" required>
                <MultiLocationDropdown
                  options={locationOptions}
                  value={form.loc}
                  onChange={(val) => setField('loc', val)}
                  placeholder="Select location(s)"
                  emptyText="No locations defined"
                />
              </InlineCell>
              <InlineCell label="Department" required>
                <select
                  value={form.deptName}
                  onChange={(e) => setField('deptName', e.target.value)}
                  className={inlineInputCls}
                >
                  {departmentOptions.length === 0 ? (
                    <option value="">No departments defined</option>
                  ) : (
                    <>
                      <option value="">Select Department</option>
                      {departmentOptions.map(d => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </>
                  )}
                </select>
              </InlineCell>
              <InlineCell label="Designation" required>
                <select
                  value={form.desig}
                  onChange={(e) => setField('desig', e.target.value)}
                  className={inlineInputCls}
                >
                  {designationOptions.length === 0 ? (
                    <option value="">There is no defined data</option>
                  ) : (
                    <>
                      <option value="">Select Designation</option>
                      {designationOptions.map(d => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </>
                  )}
                </select>
              </InlineCell>
            </div>

            {/* ROW 4: SHIFT, ESIC, PF */}
            <div style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr 1fr', gap: '6px', alignItems: 'start' }}>
              <div className="bg-white rounded-md border border-red-100 px-2.5 py-1.5 space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[10px] font-extrabold uppercase tracking-tight text-red-900">
                    Shift <span className="text-red-600">*</span>
                  </span>
                  {form.assignedShifts.length < 3 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeShifts.length === 0) {
                          toast('No active shifts defined. Please create a shift in Shift Division first.', 'warning');
                          return;
                        }
                        const used = new Set(form.assignedShifts.map(a => a.shiftId));
                        const nextShift = activeShifts.find(s => !used.has(s.shift_id) && isShiftAllowedForDept(s, form.deptName));
                        if (!nextShift) {
                          toast(`Only ${activeShifts.length} active shift(s) defined. Create another shift in Shift Division to assign up to 3 distinct shifts.`, 'warning');
                          return;
                        }
                        setField('assignedShifts', [
                          ...form.assignedShifts,
                          { shiftId: nextShift.shift_id, isPrimary: false, applicableDays: [0, 1, 2, 3, 4, 5, 6] }
                        ]);
                      }}
                      style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                      className="px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer hover:opacity-90"
                    >
                      + Add Shift
                    </button>
                  )}
                </div>
                <div className="space-y-1">
                  {form.assignedShifts.map((assign, idx) => (
                    <div key={assign.shiftId || idx} className="flex items-center gap-1.5">
                      <span
                        style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                        className="px-1.5 py-0.5 rounded text-[9.5px] font-bold shrink-0"
                      >
                        #{idx + 1}
                      </span>
                      <select
                        value={assign.shiftId}
                        onChange={(e) => {
                          const newId = e.target.value;
                          if (form.assignedShifts.some((a, i) => i !== idx && a.shiftId === newId)) return;
                          setField(
                            'assignedShifts',
                            form.assignedShifts.map((a, i) => (i === idx ? { ...a, shiftId: newId } : a))
                          );
                        }}
                        className="h-6 px-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-900 focus:outline-none focus:border-red-500"
                      >
                        {activeShifts.map(s => {
                          const cfg = s?.config && typeof s.config === 'object' ? s.config : {};
                          const isSpecial = String(s?.shift_id || '').startsWith('dept_special_') || Boolean(cfg.isDepartmentSpecial);
                          const targetDept = String(cfg.targetDepartment || s?.name?.replace(/\s*Special Shift$/i, '') || '').trim();
                          const allowed = isShiftAllowedForDept(s, form.deptName);
                          return (
                            <option key={s.shift_id} value={s.shift_id} disabled={!allowed}>
                              {s.name} ({s.start_time} - {s.end_time}){isSpecial && !allowed && targetDept ? ` — ${targetDept} Only` : ''}
                            </option>
                          );
                        })}
                      </select>
                      {form.assignedShifts.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSetPrimaryShift(assign.shiftId)}
                            style={
                              assign.isPrimary
                                ? { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                                : { backgroundColor: '#F1F5F9', color: '#475569', border: '1px solid #CBD5E1' }
                            }
                            className="px-1.5 py-0.5 rounded text-[9.5px] font-bold cursor-pointer shrink-0"
                          >
                            {assign.isPrimary ? 'Primary' : 'Set'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleShift(assign.shiftId)}
                            style={{ color: '#94A3B8' }}
                            className="px-1 hover:text-red-600 cursor-pointer shrink-0"
                            title="Remove shift"
                          >
                            <i className="fa-solid fa-xmark text-[10px]"></i>
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <InlineCell label="ESIC">
                <YesNoPill value={form.esicEnabled} onChange={(v) => setField('esicEnabled', v)} />
                {form.esicEnabled && (
                  <input
                    type="text"
                    value={form.esicNumber}
                    onChange={(e) => setField('esicNumber', e.target.value)}
                    placeholder="ESIC No."
                    className={inlineInputCls}
                  />
                )}
              </InlineCell>

              <InlineCell label="Provident Fund">
                <YesNoPill value={form.pfEnabled} onChange={(v) => setField('pfEnabled', v)} />
                {form.pfEnabled && (
                  <input
                    type="text"
                    value={form.pfNumber}
                    onChange={(e) => setField('pfNumber', e.target.value)}
                    placeholder="PF No."
                    className={inlineInputCls}
                  />
                )}
              </InlineCell>
            </div>

            {/* ROW 5: GLOBAL, UNIFORMS, OVERTIME, GROUP PERSONAL ACCIDENT */}
            <div style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr max-content 1fr', gap: '6px' }}>
              <InlineCell label="Global">
                <YesNoPill value={form.globalFacility} onChange={(v) => setField('globalFacility', v)} />
              </InlineCell>
              <InlineCell label="Uniforms">
                <YesNoPill value={form.uniformsEnabled} onChange={(v) => setField('uniformsEnabled', v)} />
                {form.uniformsEnabled && (
                  <input
                    type="date"
                    value={form.uniformIssueDate}
                    onChange={(e) => setField('uniformIssueDate', e.target.value)}
                    className={inlineInputCls}
                  />
                )}
              </InlineCell>
              <InlineCell label="Overtime">
                <YesNoPill value={form.overtimeEnabled} onChange={(v) => setField('overtimeEnabled', v)} />
              </InlineCell>
              <InlineCell label="Group Personal Accident">
                <YesNoPill value={form.groupPersonalAccident} onChange={(v) => setField('groupPersonalAccident', v)} />
                {form.groupPersonalAccident && (
                  <input
                    type="date"
                    value={form.accidentInsuranceDate}
                    onChange={(e) => setField('accidentInsuranceDate', e.target.value)}
                    className={inlineInputCls}
                  />
                )}
              </InlineCell>
            </div>

            {/* ROW 6: BANK DETAILS & SALARY ACCOUNT */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', alignItems: 'start' }}>
              <div className="bg-white rounded-lg border border-red-100 p-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-red-800">
                    Bank Details
                  </span>
                  <select
                    value={form.bankAccountType}
                    onChange={(e) => setField('bankAccountType', e.target.value)}
                    className="h-6 px-2 rounded border border-red-200 bg-red-50 text-[10.5px] font-bold text-red-800 focus:outline-none cursor-pointer"
                  >
                    {BANK_ACCOUNT_TYPES.map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px' }}>
                  <InlineCell label="Bank Name">
                    <input
                      type="text"
                      value={form.bankName}
                      onChange={(e) => setField('bankName', e.target.value)}
                      placeholder="Bank Name"
                      className={inlineInputCls}
                    />
                  </InlineCell>
                  <InlineCell label="Account No">
                    <input
                      type="text"
                      value={form.bankAccountNumber}
                      onChange={(e) => setField('bankAccountNumber', e.target.value)}
                      placeholder="Account No."
                      className={inlineInputCls}
                    />
                  </InlineCell>
                  <InlineCell label="IFSC">
                    <input
                      type="text"
                      value={form.bankIfsc}
                      onChange={(e) => setField('bankIfsc', e.target.value.toUpperCase())}
                      placeholder="IFSC Code"
                      className={inlineInputCls}
                    />
                  </InlineCell>
                  <InlineCell label="Upload Pic">
                    <CompactFileUpload
                      fileObj={form.bankDocument}
                      onSelect={(f) => handleFileRead('bankDocument', f)}
                      onClear={() => setField('bankDocument', null)}
                      onPreview={(f) => setPreviewDoc({ title: 'Bank Document', file: f })}
                    />
                  </InlineCell>
                </div>
              </div>

              <div className="bg-white rounded-lg border border-red-100 p-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-red-800">
                    Salary Account
                  </span>
                  <YesNoPill value={form.salaryAccountEnabled} onChange={(v) => setField('salaryAccountEnabled', v)} />
                </div>
                {form.salaryAccountEnabled && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px' }}>
                    <InlineCell label="Account No">
                      <input
                        type="text"
                        value={form.salaryAccountNumber}
                        onChange={(e) => setField('salaryAccountNumber', e.target.value)}
                        placeholder="Account No."
                        className={inlineInputCls}
                      />
                    </InlineCell>
                    <InlineCell label="IFSC Code">
                      <input
                        type="text"
                        value={form.salaryAccountIfsc}
                        onChange={(e) => setField('salaryAccountIfsc', e.target.value.toUpperCase())}
                        placeholder="IFSC Code"
                        className={inlineInputCls}
                      />
                    </InlineCell>
                    <InlineCell label="Upload Pic" className="col-span-2">
                      <CompactFileUpload
                        fileObj={form.salaryAccountDocument}
                        onSelect={(f) => handleFileRead('salaryAccountDocument', f)}
                        onClear={() => setField('salaryAccountDocument', null)}
                        onPreview={(f) => setPreviewDoc({ title: 'Salary Account Picture', file: f })}
                      />
                    </InlineCell>
                  </div>
                )}
              </div>
            </div>

            {/* ROW 7: EMPLOYMENT STATUS & CHANGE PASSWORD (LAST SECTION) */}
            <div style={{ display: 'grid', gridTemplateColumns: form.isActive ? '1fr 1.5fr' : '1fr 1fr 1.5fr 1.5fr', gap: '6px' }}>
              <InlineCell label="Active">
                <YesNoPill value={form.isActive} onChange={(v) => setField('isActive', v)} />
              </InlineCell>
              {!form.isActive && (
                <>
                  <InlineCell label="Left Date" required>
                    <input
                      type="date"
                      value={form.leftDate}
                      onChange={(e) => setField('leftDate', e.target.value)}
                      className={inlineInputCls}
                    />
                  </InlineCell>
                  <InlineCell label="Reason">
                    <input
                      type="text"
                      value={form.leftReason}
                      onChange={(e) => setField('leftReason', e.target.value)}
                      placeholder="Enter reason"
                      className={inlineInputCls}
                    />
                  </InlineCell>
                </>
              )}
              <InlineCell label="Password">
                {canEditPassword ? (
                  <div className="flex items-center gap-1.5 flex-wrap w-full">
                    <button
                      type="button"
                      onClick={() => {
                        setPasswordActionMode((prev) => (prev === 'default' ? 'keep' : 'default'));
                        setCustomPasswordInput('');
                      }}
                      style={{
                        backgroundColor: passwordActionMode === 'default' ? '#DC2626' : '#FFFFFF',
                        color: passwordActionMode === 'default' ? '#FFFFFF' : '#334155',
                        border: `1px solid ${passwordActionMode === 'default' ? '#DC2626' : '#CBD5E1'}`
                      }}
                      className="px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer"
                    >
                      Default Password
                    </button>
                    <button
                      type="button"
                      onClick={() => setPasswordActionMode((prev) => (prev === 'custom' ? 'keep' : 'custom'))}
                      style={{
                        backgroundColor: passwordActionMode === 'custom' ? '#DC2626' : '#FFFFFF',
                        color: passwordActionMode === 'custom' ? '#FFFFFF' : '#334155',
                        border: `1px solid ${passwordActionMode === 'custom' ? '#DC2626' : '#CBD5E1'}`
                      }}
                      className="px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer"
                    >
                      Change Password
                    </button>
                    {passwordActionMode === 'custom' && (
                      <input
                        type="text"
                        value={customPasswordInput}
                        onChange={(e) => setCustomPasswordInput(e.target.value)}
                        placeholder="Enter new password"
                        className={`${inlineInputCls} flex-1 min-w-[140px]`}
                        autoFocus
                      />
                    )}
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-400">Admin managed</span>
                )}
              </InlineCell>
            </div>
          </div>

          {/* Sticky Footer */}
          <div className="px-4 py-2.5 bg-white border-t border-red-100 flex items-center justify-between gap-3 shrink-0">
            <div>
              {canDeleteEmployee && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDelete}
                  style={{ backgroundColor: '#FEE2E2', color: '#B91C1C', border: '1px solid #FCA5A5' }}
                  className="h-9 px-4 rounded-xl text-xs font-extrabold cursor-pointer hover:opacity-90 inline-flex items-center gap-1.5"
                >
                  <i className="fa-solid fa-trash-can text-xs"></i>
                  <span>Delete Employee</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                disabled={saving}
                onClick={closeModal}
                className="h-9 px-5 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-bold cursor-pointer transition"
              >
                Exit
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                className="h-9 px-6 rounded-xl hover:opacity-95 disabled:opacity-60 text-xs font-extrabold shadow-sm inline-flex items-center gap-2 cursor-pointer transition"
              >
                {saving ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i>
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-floppy-disk"></i>
                    <span>Save Changes</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Document Preview Lightbox */}
      {previewDoc?.file && (
        <div
          className="fixed inset-0 z-[10000] bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="bg-white border border-red-200 border-t-4 border-t-red-600 rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-red-100 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">{previewDoc.title}</h4>
                <p className="text-[11px] text-slate-500">{previewDoc.file.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="w-8 h-8 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div className="p-4 flex-1 overflow-auto bg-slate-50 flex items-center justify-center">
              {String(previewDoc.file.type || '').startsWith('image/') ? (
                <img
                  src={previewDoc.file.dataUrl}
                  alt={previewDoc.file.name}
                  className="max-h-[65vh] rounded-lg border border-slate-200 object-contain"
                />
              ) : String(previewDoc.file.type || '').includes('pdf') ? (
                <iframe
                  src={previewDoc.file.dataUrl}
                  title={previewDoc.file.name}
                  className="w-full h-[65vh] rounded-lg border border-slate-200"
                />
              ) : (
                <a
                  href={previewDoc.file.dataUrl}
                  download={previewDoc.file.name}
                  className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-bold"
                >
                  Download {previewDoc.file.name}
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
