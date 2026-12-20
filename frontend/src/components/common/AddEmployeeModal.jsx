// Employee Profile & Registration Card Modal
// Ultra-compact single-page Red & White HRMS Registration Sheet (Inline Label + Input rows, zero wasted space)
// Persists standard columns + extra_meta JSONB to PostgreSQL via OrgStoreContext -> POST /api/employees

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import MultiLocationDropdown from './MultiLocationDropdown';
import { isSpecialShiftObj } from '../../utils/shiftHelpers';
import SpecialShiftTag from './SpecialShiftTag';
import YesNoPill from './YesNoPill';
import AddressReportingRow from './AddressReportingRow';
import ModalPortal from './ModalPortal';
import { useManagerOptions } from '../../hooks/useManagerOptions';
import { normalizeEmployeeAddress } from '../../utils/managerOptions';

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

function getDobMonthLabel(dobStr) {
  if (!dobStr) return '';
  const d = new Date(dobStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { month: 'long' });
}

function InlineCell({ label, required = false, error = '', fieldKey = '', className = '', children }) {
  return (
    <div className={`flex flex-col justify-center ${className}`} data-field-wrap={fieldKey || undefined}>
      <div
        className={`flex items-center gap-1.5 px-2 py-0.5 rounded-md border transition-colors ${
          error ? 'border-red-500 bg-red-50/40 ring-1 ring-red-200' : 'border-slate-200 bg-white focus-within:border-slate-400'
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
            style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
            className="h-6 px-1.5 rounded-md hover:opacity-90 text-[10px] font-bold shrink-0 cursor-pointer"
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

export default function AddEmployeeModal() {
  const { activeModal, closeModal, toast } = useModal();
  const {
    currentOrgKey,
    addEmployee,
    shifts,
    orgBranches,
    activeDepartments,
    definedDepartments,
    definedDesignations,
    reloadDefinedDeptsAndDesigs,
    reloadShifts
  } = useOrgStore();
  const { provisionedUsers, setProvisionedUsers } = useAuth();

  const existingPhoneMap = useMemo(() => {
    const map = new Map();
    const register = (rawPhone, name, punch) => {
      const digits = String(rawPhone || '').replace(/\D/g, '');
      if (digits.length < 10) return;
      const tail = digits.slice(-10);
      if (!map.has(tail)) {
        map.set(tail, {
          name: String(name || 'another user').trim() || 'another user',
          punch: String(punch || '').trim()
        });
      }
    };
    (activeDepartments || []).forEach(dept => {
      (dept?.employees || []).forEach(emp => register(emp?.phone, emp?.name, emp?.punc || emp?.punch));
    });
    (provisionedUsers || []).forEach(u => register(u?.phone, u?.name, u?.punch));
    return map;
  }, [activeDepartments, provisionedUsers]);

  const getDuplicatePhoneMessage = (rawPhone) => {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (digits.length !== 10) return '';
    const existing = existingPhoneMap.get(digits);
    if (!existing) return '';
    const ownerLabel = existing.punch
      ? `${existing.name} (Punch #${existing.punch})`
      : existing.name;
    return `Phone number "${digits}" is already registered to "${ownerLabel}" in the database.`;
  };

  const isOpen = activeModal?.id === 'addEmployeeModal' || activeModal?.id === 'addEmployee';

  const departmentOptions = useMemo(
    () => (Array.isArray(definedDepartments) ? definedDepartments : []),
    [definedDepartments]
  );

  const designationOptions = useMemo(
    () => (Array.isArray(definedDesignations) ? definedDesignations : []),
    [definedDesignations]
  );

  const locationOptions = useMemo(() => {
    const fromBranches = (orgBranches || [])
      .map(b => (typeof b === 'string' ? b : (b?.name || b?.loc || b?.branchName)))
      .filter(Boolean);
    return buildUniqueOptions(fromBranches, []);
  }, [orgBranches]);

  const { managerOptions, isLoading: loadingManagers } = useManagerOptions(currentOrgKey, {
    enabled: isOpen
  });

  const activeShifts = useMemo(() => {
    return (shifts || []).filter(
      s => s.is_active !== false && !String(s.shift_id || '').startsWith('dept_special_') && !s.config?.isDepartmentSpecial
    );
  }, [shifts]);

  const buildInitialForm = () => {
    const firstShiftId = activeShifts[0]?.shift_id || '';
    const today = new Date().toISOString().slice(0, 10);
    return {
      name: '',
      dob: '',
      doj: today,
      phone: '',
      anniversaryDate: '',
      passwordMode: 'same',
      customPassword: '',
      role: activeModal?.payload?.defaultRole || activeModal?.data?.defaultRole || 'Employee',
      emeContact: '',
      emePerson: 'Spouse',
      punch: '',
      loc: locationOptions[0] || '',
      dept: '',
      desig: '',
      proofType: 'Aadhaar Card',
      proofFile: null,
      address: '',
      reportingManager: '',
      reportingManagerKey: '',
      reportingManagerPhone: '',
      assignedShifts: firstShiftId ? [{ shiftId: firstShiftId, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }] : [],
      esicEnabled: false,
      esicNumber: '',
      pfEnabled: false,
      pfNumber: '',
      globalFacility: false,
      uniformsEnabled: false,
      uniformIssueDate: '',
      overtimeEnabled: false,
      groupPersonalAccident: false,
      accidentInsuranceDate: '',
      bankAccountType: 'Savings',
      bankName: '',
      bankAccountNumber: '',
      bankIfsc: '',
      bankDocument: null,
      salaryAccountEnabled: false,
      salaryAccountDocument: null,
      salaryAccountNumber: '',
      salaryAccountIfsc: '',
      isActive: true,
      leftDate: '',
      leftReason: ''
    };
  };

  const [formData, setFormData] = useState(buildInitialForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [previewDoc, setPreviewDoc] = useState(null);
  const modalBodyRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      if (reloadDefinedDeptsAndDesigs) reloadDefinedDeptsAndDesigs();
      if (reloadShifts) reloadShifts();
      setFormData(buildInitialForm());
      setFieldErrors({});
      setFormError('');
      setFormSuccess('');
      setPreviewDoc(null);
    }
  }, [isOpen, activeModal?.payload?.defaultRole, activeModal?.data?.defaultRole, activeShifts[0]?.shift_id]);

  if (!isOpen) return null;

  const validateSingleField = (key, val, data = formData) => {
    const todayIso = new Date().toISOString().slice(0, 10);
    switch (key) {
      case 'name': {
        const clean = String(val || '').trim();
        return (!clean || clean.length < 2) ? 'Full name required (min 2 chars)' : '';
      }
      case 'dob': {
        if (!val || Number.isNaN(Date.parse(val))) return 'Date of birth is required';
        if (val > todayIso) return 'DOB cannot be in the future';
        return '';
      }
      case 'doj': {
        if (!val || Number.isNaN(Date.parse(val))) return 'Date of joining is required';
        return '';
      }
      case 'phone': {
        const digits = String(val || '').replace(/\D/g, '');
        if (digits.length !== 10) return '10-digit mobile number required';
        return getDuplicatePhoneMessage(digits);
      }
      case 'emeContact': {
        const raw = String(val || '').trim();
        const digits = raw.replace(/\D/g, '');
        return (raw && digits.length !== 10) ? 'Must be 10 digits' : '';
      }
      case 'punch': {
        return !String(val || '').trim() ? 'Punch ID is required' : '';
      }
      case 'loc': return !String(val || '').trim() ? 'Location is required' : '';
      case 'dept': return !String(val || '').trim() ? 'Department is required' : '';
      case 'desig': return !String(val || '').trim() ? 'Designation is required' : '';
      case 'esicNumber': {
        if (!data.esicEnabled) return '';
        return !String(val || '').trim() ? 'ESIC No. required' : '';
      }
      case 'pfNumber': {
        if (!data.pfEnabled) return '';
        return !String(val || '').trim() ? 'Provident Fund No. required' : '';
      }
      case 'bankIfsc': {
        const v = String(val || '').trim().toUpperCase();
        return (v && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v)) ? 'Invalid IFSC (e.g. ICIC0001234)' : '';
      }
      case 'salaryAccountIfsc': {
        if (!data.salaryAccountEnabled) return '';
        const v = String(val || '').trim().toUpperCase();
        return (v && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v)) ? 'Invalid IFSC (e.g. ICIC0001234)' : '';
      }
      case 'leftDate': {
        if (data.isActive) return '';
        return !val ? 'Left Date required when Inactive' : '';
      }
      default:
        return '';
    }
  };

  const handleFieldBlur = (key) => {
    const err = validateSingleField(key, formData[key], formData);
    setFieldErrors(prev => {
      const next = { ...prev };
      if (err) next[key] = err;
      else delete next[key];
      return next;
    });
  };

  const setField = (key, val) => {
    const nextData = { ...formData, [key]: val };
    setFormData(nextData);
    if (formError) setFormError('');
    setFieldErrors(prev => {
      const next = { ...prev };
      if (key === 'esicEnabled' && !val) delete next.esicNumber;
      if (key === 'pfEnabled' && !val) delete next.pfNumber;
      if (key === 'salaryAccountEnabled' && !val) delete next.salaryAccountIfsc;
      if (key === 'isActive' && val) delete next.leftDate;
      if (key === 'phone') {
        const digits = String(val || '').replace(/\D/g, '');
        if (digits.length === 10) {
          const dupMsg = getDuplicatePhoneMessage(digits);
          if (dupMsg) next.phone = dupMsg;
          else if (prev.phone) delete next.phone;
        } else if (prev.phone) {
          delete next.phone;
        }
      } else if (prev[key]) {
        const err = validateSingleField(key, val, nextData);
        if (err) next[key] = err;
        else delete next[key];
      }
      return next;
    });
  };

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
    setFormData(prev => {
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
    setFormData(prev => ({
      ...prev,
      assignedShifts: (prev.assignedShifts || []).map(s => ({ ...s, isPrimary: s.shiftId === shiftId }))
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const cleanName = formData.name.trim();
    const cleanPhone = formData.phone.replace(/\D/g, '');
    const cleanEmePhone = formData.emeContact.replace(/\D/g, '');
    const keysToCheck = [
      'name', 'dob', 'doj', 'phone', 'emeContact', 'punch',
      'loc', 'dept', 'desig', 'esicNumber', 'pfNumber',
      'bankIfsc', 'salaryAccountIfsc', 'leftDate'
    ];
    const errors = {};
    for (const k of keysToCheck) {
      const err = validateSingleField(k, formData[k], formData);
      if (err) errors[k] = err;
    }
    if (!Array.isArray(formData.assignedShifts) || formData.assignedShifts.length === 0 || !formData.assignedShifts[0]?.shiftId) {
      errors.shift = 'At least 1 shift required';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Please fix the highlighted fields before saving.');
      const firstKey = Object.keys(errors)[0];
      setTimeout(() => {
        const wrap = modalBodyRef.current?.querySelector(`[data-field-wrap="${firstKey}"]`);
        const focusEl = wrap?.querySelector('input, select, button');
        if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (focusEl && typeof focusEl.focus === 'function') focusEl.focus();
      }, 30);
      return;
    }

    setFieldErrors({});
    setFormError('');
    setSubmitting(true);

    try {
      const punchId = formData.punch.trim();
      const cleanDept = formData.dept.trim();
      const cleanDesig = formData.desig.trim();
      const cleanLoc = formData.loc.trim();
      const assignedList = Array.isArray(formData.assignedShifts) ? formData.assignedShifts : [];
      const primaryAssign = assignedList.find(a => a.isPrimary) || assignedList[0] || null;
      const chosenShift = primaryAssign ? (shifts || []).find(s => s.shift_id === primaryAssign.shiftId) : null;
      const shiftStr = chosenShift ? `${chosenShift.start_time} - ${chosenShift.end_time}` : '';
      const chosenPassword = formData.passwordMode === 'change' ? formData.customPassword.trim() : cleanPhone;

      const extraMeta = {
        anniversaryDate: formData.anniversaryDate || '',
        address: normalizeEmployeeAddress(formData.address),
        reportingManager: formData.reportingManager || '',
        reportingManagerKey: formData.reportingManagerKey || '',
        reportingManagerPhone: formData.reportingManagerPhone || '',
        documents: {
          proofType: formData.proofType || '',
          proofFile: formData.proofFile || null
        },
        statutory: {
          esicEnabled: Boolean(formData.esicEnabled),
          esicNumber: formData.esicEnabled ? formData.esicNumber.trim() : '',
          pfEnabled: Boolean(formData.pfEnabled),
          pfNumber: formData.pfEnabled ? formData.pfNumber.trim() : ''
        },
        facilities: {
          global: Boolean(formData.globalFacility),
          uniforms: Boolean(formData.uniformsEnabled),
          uniformIssueDate: formData.uniformsEnabled ? (formData.uniformIssueDate || '') : '',
          overtime: Boolean(formData.overtimeEnabled)
        },
        insurance: {
          groupPersonalAccident: Boolean(formData.groupPersonalAccident),
          date: formData.groupPersonalAccident ? (formData.accidentInsuranceDate || '') : ''
        },
        bankDetails: {
          accountType: formData.bankAccountType || 'Savings',
          bankName: formData.bankName.trim(),
          accountNumber: formData.bankAccountNumber.trim(),
          ifscCode: formData.bankIfsc.trim().toUpperCase(),
          document: formData.bankDocument || null
        },
        salaryAccount: {
          enabled: Boolean(formData.salaryAccountEnabled),
          document: formData.salaryAccountEnabled ? (formData.salaryAccountDocument || null) : null,
          accountNumber: formData.salaryAccountEnabled ? formData.salaryAccountNumber.trim() : '',
          ifscCode: formData.salaryAccountEnabled ? formData.salaryAccountIfsc.trim().toUpperCase() : ''
        },
        status: formData.isActive ? 'active' : 'inactive',
        terminated: !formData.isActive,
        leftDate: !formData.isActive ? (formData.leftDate || '') : '',
        leftReason: !formData.isActive ? formData.leftReason.trim() : ''
      };

      const newEmp = {
        punc: punchId,
        empKey: `punc_${punchId}`,
        name: cleanName,
        desig: cleanDesig,
        loc: cleanLoc,
        deptName: cleanDept,
        phone: cleanPhone,
        doj: formData.doj,
        dob: formData.dob || '',
        dobMonth: getDobMonthLabel(formData.dob),
        emePerson: formData.emePerson.trim(),
        emeContact: cleanEmePhone,
        shift: shiftStr,
        isDynamicShift: true,
        assignedShiftId: chosenShift?.shift_id || 'shift_general',
        assignedShifts: assignedList,
        salary: 24000,
        newJoiner: true,
        extraMeta,
        days: {},
        dayDetails: {}
      };

      const newUser = {
        id: `USR-${Date.now()}`,
        empKey: `punc_${punchId}`,
        orgKey: currentOrgKey || 'yashhonda',
        name: cleanName,
        phone: cleanPhone,
        password: chosenPassword,
        role: formData.role || 'Employee',
        location: cleanLoc,
        dept: cleanDept,
        desig: cleanDesig,
        punch: punchId,
        doj: formData.doj,
        salary: 24000,
        mustChangePassword: formData.passwordMode !== 'change'
      };

      if (addEmployee) {
        const res = await addEmployee(newEmp, newUser);
        if (res && res.ok === false) {
          const msg = res.message || res.error || 'Failed to save employee to database.';
          if (res.code === 'DUPLICATE_PHONE' || /phone number.*already|mobile number.*already/i.test(msg)) {
            setFieldErrors(prev => ({ ...prev, phone: msg }));
          }
          setFormError(msg);
          toast(msg, res.status === 409 ? 'warning' : 'error');
          setSubmitting(false);
          return;
        }
      }

      if (setProvisionedUsers) {
        const cleanPhoneTail = cleanPhone.slice(-10);
        const dedupedUser = {
          ...newUser,
          userKey: newUser.userKey || `phone_${cleanPhone}`,
          roleKey: newUser.role || 'Employee'
        };
        setProvisionedUsers(prev => {
          const filtered = (prev || []).filter(u =>
            u.empKey !== dedupedUser.empKey &&
            String(u.phone || '').replace(/\D/g, '').slice(-10) !== cleanPhoneTail
          );
          return [dedupedUser, ...filtered];
        });
      }

      setFormSuccess(`Employee "${cleanName}" registered successfully (Punch #${punchId}).`);
      toast(`Employee "${cleanName}" registered successfully (Punch #${punchId}).`, 'success');
      setTimeout(() => {
        closeModal();
      }, 900);
    } catch (err) {
      const msg = err?.message || 'Error saving employee.';
      setFormError(msg);
      toast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      id="modal-add-employee"
      style={{ zIndex: 9999 }}
      className="fixed inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-2 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) closeModal();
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
              <i className="fa-solid fa-user-plus"></i>
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black tracking-tight text-red-700 leading-tight">
                Master Employee Card
              </h2>
              <p className="text-xs font-semibold text-slate-600">
                Register new staff profile &amp; biometric punch mapping
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={closeModal}
            className="w-8 h-8 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 flex items-center justify-center cursor-pointer"
            aria-label="Close"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Single-Page Compact Form */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div ref={modalBodyRef} className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2.5 space-y-2" style={{ backgroundColor: '#F8FAFC' }}>
            {formError && (
              <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-300 text-red-700 text-xs font-semibold flex items-center gap-2">
                <i className="fa-solid fa-circle-exclamation"></i>
                <span>{formError}</span>
              </div>
            )}
            {formSuccess && (
              <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-700 text-xs font-semibold flex items-center gap-2">
                <i className="fa-solid fa-circle-check"></i>
                <span>{formSuccess}</span>
              </div>
            )}

            {/* ROW 1: NAME, DOB, DOJ, MOB NUM, DOA */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '6px' }}>
              <InlineCell label="Name" required error={fieldErrors.name} fieldKey="name">
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setField('name', e.target.value)}
                  onBlur={() => handleFieldBlur('name')}
                  placeholder="Full Name"
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="DOB" required error={fieldErrors.dob} fieldKey="dob">
                <input
                  type="date"
                  value={formData.dob}
                  onChange={(e) => setField('dob', e.target.value)}
                  onBlur={() => handleFieldBlur('dob')}
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="DOJ" required error={fieldErrors.doj} fieldKey="doj">
                <input
                  type="date"
                  value={formData.doj}
                  onChange={(e) => setField('doj', e.target.value)}
                  onBlur={() => handleFieldBlur('doj')}
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="Mob Num" required error={fieldErrors.phone} fieldKey="phone">
                <input
                  type="tel"
                  maxLength={10}
                  value={formData.phone}
                  onChange={(e) => setField('phone', e.target.value.replace(/\D/g, '').slice(0, 10))}
                  onBlur={() => handleFieldBlur('phone')}
                  placeholder="10-digit mobile"
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="Anniversary">
                <input
                  type="date"
                  value={formData.anniversaryDate}
                  onChange={(e) => setField('anniversaryDate', e.target.value)}
                  className={inlineInputCls}
                />
              </InlineCell>
            </div>

            {/* ROW 2: TYPE OF EMPLOYEE, EMERGENCY CONT, RELATION, PUNCH ID */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '6px' }}>
              <InlineCell label="Type" required>
                <select
                  value={formData.role}
                  onChange={(e) => setField('role', e.target.value)}
                  className={inlineInputCls}
                >
                  {ROLE_OPTIONS.map(r => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
              </InlineCell>
              <InlineCell label="Emergency" error={fieldErrors.emeContact}>
                <input
                  type="tel"
                  maxLength={10}
                  value={formData.emeContact}
                  onChange={(e) => setField('emeContact', e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="10-digit no."
                  className={inlineInputCls}
                />
              </InlineCell>
              <InlineCell label="Relation">
                <select
                  value={formData.emePerson}
                  onChange={(e) => setField('emePerson', e.target.value)}
                  className={inlineInputCls}
                >
                  {RELATION_OPTIONS.map(rel => (
                    <option key={rel} value={rel}>{rel}</option>
                  ))}
                </select>
              </InlineCell>
              <InlineCell label="Punch ID" required error={fieldErrors.punch}>
                <input
                  type="text"
                  value={formData.punch}
                  onChange={(e) => setField('punch', e.target.value)}
                  placeholder="Enter Punch ID"
                  className={inlineInputCls}
                />
              </InlineCell>
            </div>

            {/* ROW 3: ADD PROOF, PROOF TYPE, LOCATION, DEPARTMENT, DESIGNATION */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '6px' }}>
              <InlineCell label="Proof Type">
                <select
                  value={formData.proofType}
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
                  fileObj={formData.proofFile}
                  onSelect={(f) => handleFileRead('proofFile', f)}
                  onClear={() => setField('proofFile', null)}
                  onPreview={(f) => setPreviewDoc({ title: `${formData.proofType} Proof`, file: f })}
                />
              </InlineCell>
              <InlineCell label="Location" required error={fieldErrors.loc}>
                <MultiLocationDropdown
                  options={locationOptions}
                  value={formData.loc}
                  onChange={(val) => setField('loc', val)}
                  placeholder="Select location(s)"
                  emptyText="There is no defined data"
                />
              </InlineCell>
              <InlineCell label="Department" required error={fieldErrors.dept} fieldKey="dept">
                <select
                  value={formData.dept}
                  onChange={(e) => setField('dept', e.target.value)}
                  className={inlineInputCls}
                >
                  {departmentOptions.length === 0 ? (
                    <option value="">There is no defined data</option>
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
              <InlineCell label="Designation" required error={fieldErrors.desig} fieldKey="desig">
                <select
                  value={formData.desig}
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

            {/* ADDRESS & REPORTING MANAGER */}
            <AddressReportingRow
              CellComponent={InlineCell}
              inputClassName={inlineInputCls}
              address={formData.address}
              reportingManager={formData.reportingManager}
              reportingManagerKey={formData.reportingManagerKey}
              managerOptions={managerOptions}
              loadingManagers={loadingManagers}
              onAddressChange={(val) => setField('address', val)}
              onAddressBlur={(val) => setField('address', val)}
              onManagerChangeMeta={(meta) => setFormData(prev => ({ ...prev, ...meta }))}
            />

            {/* ROW 4: SHIFT, ESIC, PF */}
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: '6px', alignItems: 'start' }}>
              <div className="bg-white rounded-md border border-slate-200 px-2.5 py-1.5 space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[10px] font-extrabold uppercase tracking-tight text-red-900">
                    Shift <span className="text-red-600">*</span>
                  </span>
                  {formData.assignedShifts.length < 3 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeShifts.length === 0) {
                          toast('No active shifts defined. Please create a shift in Shift Division first.', 'warning');
                          return;
                        }
                        const used = new Set(formData.assignedShifts.map(a => a.shiftId));
                        const nextShift = activeShifts.find(s => !used.has(s.shift_id));
                        if (!nextShift) {
                          toast(`Only ${activeShifts.length} active shift(s) defined. Create another shift in Shift Division to assign up to 3 distinct shifts.`, 'warning');
                          return;
                        }
                        setField('assignedShifts', [
                          ...formData.assignedShifts,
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
                {fieldErrors.shift && (
                  <div className="text-[10px] font-bold text-red-600">{fieldErrors.shift}</div>
                )}
                <div className="space-y-1">
                  {formData.assignedShifts.map((assign, idx) => {
                    const selectedShift = activeShifts.find(s => s.shift_id === assign.shiftId) || (shifts || []).find(s => s.shift_id === assign.shiftId);
                    const isSelectedSpecial = isSpecialShiftObj(selectedShift);
                    return (
                    <div key={assign.shiftId || idx} className="flex items-center gap-1.5 flex-wrap">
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
                          if (formData.assignedShifts.some((a, i) => i !== idx && a.shiftId === newId)) return;
                          setField(
                            'assignedShifts',
                            formData.assignedShifts.map((a, i) => (i === idx ? { ...a, shiftId: newId } : a))
                          );
                        }}
                        className="h-6 px-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-900 focus:outline-none focus:border-red-500"
                      >
                        {activeShifts.length === 0 ? (
                          <option value="">No active shifts defined</option>
                        ) : (
                          activeShifts.map(s => (
                            <option key={s.shift_id} value={s.shift_id}>
                              {s.name} ({s.start_time} - {s.end_time}){isSpecialShiftObj(s) ? ' ★ Special Shift' : ''}
                            </option>
                          ))
                        )}
                      </select>
                      {isSelectedSpecial && <SpecialShiftTag size="xs" />}
                      {formData.assignedShifts.length > 1 && (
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
                  );})}
                </div>
              </div>

              <InlineCell label="ESIC" error={fieldErrors.esicNumber}>
                <YesNoPill value={formData.esicEnabled} onChange={(v) => setField('esicEnabled', v)} />
                {formData.esicEnabled && (
                  <input
                    type="text"
                    value={formData.esicNumber}
                    onChange={(e) => setField('esicNumber', e.target.value)}
                    placeholder="ESIC No."
                    className={inlineInputCls}
                  />
                )}
              </InlineCell>

              <InlineCell label="Provident Fund" error={fieldErrors.pfNumber}>
                <YesNoPill value={formData.pfEnabled} onChange={(v) => setField('pfEnabled', v)} />
                {formData.pfEnabled && (
                  <input
                    type="text"
                    value={formData.pfNumber}
                    onChange={(e) => setField('pfNumber', e.target.value)}
                    placeholder="PF No."
                    className={inlineInputCls}
                  />
                )}
              </InlineCell>
            </div>

            {/* ROW 5: GLOBAL, UNIFORMS (+ ISSUE DATE), OVERTIME, GROUP PERSONAL ACCIDENT (+ DATE) */}
            <div style={{ display: 'grid', gridTemplateColumns: '0.8fr 1.2fr 0.8fr 1.2fr', gap: '6px' }}>
              <InlineCell label="Global">
                <YesNoPill value={formData.globalFacility} onChange={(v) => setField('globalFacility', v)} />
              </InlineCell>
              <InlineCell label="Uniforms">
                <YesNoPill value={formData.uniformsEnabled} onChange={(v) => setField('uniformsEnabled', v)} />
                {formData.uniformsEnabled && (
                  <input
                    type="date"
                    value={formData.uniformIssueDate}
                    onChange={(e) => setField('uniformIssueDate', e.target.value)}
                    title="Uniform Issue Date"
                    className={inlineInputCls}
                  />
                )}
              </InlineCell>
              <InlineCell label="Overtime">
                <YesNoPill value={formData.overtimeEnabled} onChange={(v) => setField('overtimeEnabled', v)} />
              </InlineCell>
              <InlineCell label="Group Personal Accident">
                <YesNoPill value={formData.groupPersonalAccident} onChange={(v) => setField('groupPersonalAccident', v)} />
                {formData.groupPersonalAccident && (
                  <input
                    type="date"
                    value={formData.accidentInsuranceDate}
                    onChange={(e) => setField('accidentInsuranceDate', e.target.value)}
                    title="Accident Insurance Date"
                    className={inlineInputCls}
                  />
                )}
              </InlineCell>
            </div>

            {/* ROW 6: BANK DETAILS & SALARY ACCOUNT (2 SIDE-BY-SIDE COMPACT CARDS) */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', alignItems: 'start' }}>
              <div className="bg-white rounded-lg border border-red-100 p-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-red-800">
                    Bank Details
                  </span>
                  <select
                    value={formData.bankAccountType}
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
                      value={formData.bankName}
                      onChange={(e) => setField('bankName', e.target.value)}
                      placeholder="e.g. ICICI Bank"
                      className={inlineInputCls}
                    />
                  </InlineCell>
                  <InlineCell label="Account No">
                    <input
                      type="text"
                      value={formData.bankAccountNumber}
                      onChange={(e) => setField('bankAccountNumber', e.target.value)}
                      placeholder="Account No."
                      className={inlineInputCls}
                    />
                  </InlineCell>
                  <InlineCell label="IFSC">
                    <input
                      type="text"
                      value={formData.bankIfsc}
                      onChange={(e) => setField('bankIfsc', e.target.value.toUpperCase())}
                      placeholder="IFSC Code"
                      className={inlineInputCls}
                    />
                  </InlineCell>
                  <InlineCell label="Upload Pic">
                    <CompactFileUpload
                      fileObj={formData.bankDocument}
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
                  <YesNoPill value={formData.salaryAccountEnabled} onChange={(v) => setField('salaryAccountEnabled', v)} />
                </div>
                {formData.salaryAccountEnabled && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px' }}>
                    <InlineCell label="Account No">
                      <input
                        type="text"
                        value={formData.salaryAccountNumber}
                        onChange={(e) => setField('salaryAccountNumber', e.target.value)}
                        placeholder="Account No."
                        className={inlineInputCls}
                      />
                    </InlineCell>
                    <InlineCell label="IFSC Code">
                      <input
                        type="text"
                        value={formData.salaryAccountIfsc}
                        onChange={(e) => setField('salaryAccountIfsc', e.target.value.toUpperCase())}
                        placeholder="IFSC Code"
                        className={inlineInputCls}
                      />
                    </InlineCell>
                    <InlineCell label="Upload Pic" className="col-span-2">
                      <CompactFileUpload
                        fileObj={formData.salaryAccountDocument}
                        onSelect={(f) => handleFileRead('salaryAccountDocument', f)}
                        onClear={() => setField('salaryAccountDocument', null)}
                        onPreview={(f) => setPreviewDoc({ title: 'Salary Account Picture', file: f })}
                      />
                    </InlineCell>
                  </div>
                )}
              </div>
            </div>

            {/* ROW 7: EMPLOYMENT STATUS (ACTIVE YES/NO + CONDITIONAL LEFT DATE & REASON) */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr', gap: '6px' }}>
              <InlineCell label="Active">
                <YesNoPill value={formData.isActive} onChange={(v) => setField('isActive', v)} />
              </InlineCell>
              {!formData.isActive && (
                <>
                  <InlineCell label="Left Date" required error={fieldErrors.leftDate}>
                    <input
                      type="date"
                      value={formData.leftDate}
                      onChange={(e) => setField('leftDate', e.target.value)}
                      className={inlineInputCls}
                    />
                  </InlineCell>
                  <InlineCell label="Reason">
                    <input
                      type="text"
                      value={formData.leftReason}
                      onChange={(e) => setField('leftReason', e.target.value)}
                      placeholder="Enter reason"
                      className={inlineInputCls}
                    />
                  </InlineCell>
                </>
              )}
            </div>
          </div>

          {/* Sticky Footer */}
          <div className="px-4 py-2.5 bg-white border-t border-red-100 flex items-center justify-between gap-3 shrink-0">
            <p className="text-[11px] text-slate-500 hidden sm:block">
              {formData.passwordMode === 'same'
                ? 'Default password = mobile number.'
                : 'Custom login password will be provisioned.'}
            </p>
            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                disabled={submitting}
                onClick={closeModal}
                className="h-9 px-5 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-bold cursor-pointer transition"
              >
                Exit
              </button>
              <button
                type="submit"
                disabled={submitting}
                style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                className="h-9 px-6 rounded-xl hover:opacity-95 disabled:opacity-60 text-xs font-extrabold shadow-sm inline-flex items-center gap-2 cursor-pointer transition"
              >
                {submitting ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i>
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-user-check"></i>
                    <span>Save &amp; Register Employee</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Document Preview Lightbox */}
      {previewDoc?.file && (
        <ModalPortal>
        <div
          style={{ zIndex: 10050 }}
          className="fixed inset-0 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            style={{ maxHeight: '88dvh' }}
            className="bg-white border border-red-200 border-t-4 border-t-red-600 rounded-2xl max-w-2xl w-full flex flex-col overflow-hidden shadow-2xl"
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
                  style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                  className="px-4 py-2 rounded-xl hover:opacity-90 text-xs font-bold"
                >
                  Download {previewDoc.file.name}
                </a>
              )}
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}
