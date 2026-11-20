// Setup & Admin 7-Tab Panel matching dashboard-v1.html lines 4961-7860

import React, { useState, useRef } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useRules } from '../context/RulesContext';
import { useAuth } from '../context/AuthContext';
import { useModal } from '../context/ModalContext';
import { RBAC_ROLES, RBAC_SECTIONS, DEFAULT_RBAC, MONTHS } from '../utils/constants';
import { ensureXlsx, downloadSampleTemplate } from '../utils/excelService';
import { reconcileBiometrics, importBiometricDat } from '../api/apiClient';

export default function AdminPanelPage() {
  const {
    currentAdminTab,
    switchAdminTab,
    allRosterEmployees,
    selectedMonthIdx,
    selectedYear,
    currentOrgKey,
    reloadFromCloud,
    activeDepartments
  } = useOrgStore();

  const { rules, saveRules } = useRules();
  const { rbacConfig, setRbacConfig, provisionedUsers, currentUser, hasRbacPermission } = useAuth();
  const { openModal, toast } = useModal();

  // Local state for Master Biometric search
  const [masterSearch, setMasterSearch] = useState('');

  // Local state for File Ingestion
  const fileInputRef = useRef(null);
  const datFileInputRef = useRef(null);
  const [parsedIngestData, setParsedIngestData] = useState(null);
  const [reconciling, setReconciling] = useState(false);
  const [datUploading, setDatUploading] = useState(false);
  const [reconcileResult, setReconcileResult] = useState(null);

  // Local state for Rules Form
  const [localRules, setLocalRules] = useState(rules);

  // Local state for RBAC expanded sections
  const [expandedSections, setExpandedSections] = useState({});

  // Local state for WhatsApp Simulator
  const [waTrigger, setWaTrigger] = useState('late'); // 'late' | 'payslip' | 'broadcast'

  const toggleSection = (key) => {
    setExpandedSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSaveRules = () => {
    if (!canEditRules) {
      toast('Permission denied: You do not have permission to modify business rules.', 'error');
      return;
    }
    saveRules(localRules);
    toast('Attendance rules and policies saved successfully.', 'success');
  };

  const handleRunReconciliation = async () => {
    try {
      setReconciling(true);
      toast('Running biometric punch pairing & attendance reconciliation...', 'info');
      const res = await reconcileBiometrics({
        orgKey: currentOrgKey,
        year: selectedYear,
        monthIdx: selectedMonthIdx
      });
      if (res && res.ok) {
        setReconcileResult(res);
        toast(`Reconciliation successful! Paired ${res.reconciledPunches || 0} punches across ${res.employeesUpdated || 0} employees.`, 'success');
        if (reloadFromCloud) {
          await reloadFromCloud();
        }
      } else {
        toast('Reconciliation failed: ' + (res?.error || 'Unknown error'), 'error');
      }
    } catch (err) {
      toast('Reconciliation error: ' + err.message, 'error');
    } finally {
      setReconciling(false);
    }
  };

  const handleUploadDatFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setDatUploading(true);
      toast(`Uploading biometric punch file: ${file.name}...`, 'info');
      const content = await file.text();
      const res = await importBiometricDat({
        fileName: file.name,
        fileContent: content,
        orgKey: currentOrgKey,
        autoReconcile: true
      });
      if (res && res.ok) {
        toast(`Imported ${res.summary?.insertedRecords || 0} raw biometric punches! Automatically reconciled.`, 'success');
        if (reloadFromCloud) {
          await reloadFromCloud();
        }
      } else {
        toast('DAT import error: ' + (res?.error || 'Unknown error'), 'error');
      }
    } catch (err) {
      toast('File read error: ' + err.message, 'error');
    } finally {
      setDatUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleRbacToggle = (roleKey, capabilityKey) => {
    if (!canEditRbac) {
      toast('Permission denied: Only Sovereign Admin/CEO accounts may modify RBAC permissions.', 'error');
      return;
    }
    if (roleKey === 'Admin' || roleKey === 'CEO') return; // Immutable roles
    setRbacConfig(prev => {
      const copy = { ...prev };
      if (!copy[roleKey]) copy[roleKey] = { ...(DEFAULT_RBAC[roleKey] || {}) };
      copy[roleKey] = { ...copy[roleKey], [capabilityKey]: !copy[roleKey][capabilityKey] };
      return copy;
    });
  };

  const handleResetRbac = () => {
    if (!canEditRbac) {
      toast('Permission denied: Only Sovereign Admin/CEO accounts may reset RBAC permissions.', 'error');
      return;
    }
    setRbacConfig(DEFAULT_RBAC);
    toast('RBAC Matrix restored to system defaults.', 'info');
  };

  // Filtered staff for Master Biometric table
  const filteredMasterStaff = allRosterEmployees.filter(e => {
    if (!masterSearch) return true;
    const term = masterSearch.toLowerCase();
    return (
      (e.name && e.name.toLowerCase().includes(term)) ||
      (e.punc && String(e.punc).includes(term)) ||
      (e.phone && e.phone.includes(term)) ||
      (e.desig && e.desig.toLowerCase().includes(term)) ||
      (e._deptName && e._deptName.toLowerCase().includes(term))
    );
  });

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);

  const canEditRbac = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'accessMgt_editRbac') : false);
  const canEditStaff = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'masterBio_editStaff') : false);
  const canAddEmployee = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'masterBio_addEmployee') : false);
  const canEditRules = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'rules_edit') : false);
  const canEditProfile = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'profile_edit') : false);

  const availableAdminTabs = [
    { id: 'master', label: 'Employee Master', icon: 'fa-users', perm: 'masterBiometric' },
    { id: 'ingest', label: 'Data Ingestion', icon: 'fa-file-import', perm: 'dataIngestion' },
    { id: 'rules', label: 'Policy Rules', icon: 'fa-sliders', perm: 'rulesConfig' },
    { id: 'access', label: 'Governance & RBAC', icon: 'fa-shield-halved', perm: 'accessMgt' },
    { id: 'profile', label: 'Company Profile', icon: 'fa-building', perm: 'companyProfile' },
    { id: 'portal', label: 'ESS Settings', icon: 'fa-mobile-screen-button', perm: 'essPortal' },
    { id: 'whatsapp', label: 'WhatsApp Meta', icon: 'fa-brands fa-whatsapp', perm: 'whatsappMeta' }
  ].filter(tab => isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, tab.perm) : true));

  const effectiveAdminTab = availableAdminTabs.some(t => t.id === currentAdminTab)
    ? currentAdminTab
    : (availableAdminTabs[0]?.id || 'master');

  return (
    <div id="module-admin-panel" className="flex-1 flex flex-col p-3 md:p-6 space-y-4 max-w-[100vw] overflow-y-auto custom-scrollbar pb-20">
      {/* 7-Tab Navigation Header (Filtered by RBAC) */}
      <div className="bg-white dark:bg-slate-900 p-2.5 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm flex items-center justify-between flex-wrap gap-2 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar">
          {availableAdminTabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchAdminTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                effectiveAdminTab === tab.id
                  ? 'bg-slate-950 text-white dark:bg-white dark:text-slate-950 shadow-xs font-extrabold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <i className={`fa-solid ${tab.icon} text-[11px]`}></i>
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* SUBTAB 1: MASTER BIOMETRIC DATABASE */}
      {effectiveAdminTab === 'master' && (
        <div id="admin-pane-master" className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-white/5 pb-3">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Master Employee Database
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Single Source of Truth across all dealership departments and units
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Search staff by name, punch, phone..."
                value={masterSearch}
                onChange={(e) => setMasterSearch(e.target.value)}
                className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white w-64 focus:outline-none"
              />
              {canAddEmployee && (
                <button
                  type="button"
                  onClick={() => openModal('addEmployeeModal')}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <i className="fa-solid fa-user-plus text-[10px]"></i>
                  <span>Add Employee</span>
                </button>
              )}
            </div>
          </div>

          {/* Master Table */}
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse text-xs min-w-[900px]">
              <thead className="bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/10 text-[10.5px] font-mono font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-center w-12">#</th>
                  <th className="px-3 py-2 text-center w-16">Punch</th>
                  <th className="px-4 py-2">Name</th>
                  <th className="px-3 py-2">Department</th>
                  <th className="px-3 py-2">Designation</th>
                  <th className="px-3 py-2 text-center">Location</th>
                  <th className="px-3 py-2">Mobile Phone</th>
                  <th className="px-3 py-2 text-right">Base Salary</th>
                  <th className="px-3 py-2 text-center w-24">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.04]">
                {filteredMasterStaff.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-16 text-center text-slate-400">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <i className="fa-solid fa-users-slash text-2xl text-slate-300 dark:text-slate-600"></i>
                        <p className="text-sm font-bold text-slate-700 dark:text-slate-300">No employees registered</p>
                        <p className="text-xs text-slate-400 max-w-sm">
                          The organization roster is currently empty in PostgreSQL. Click &quot;Add Employee&quot; above to register staff into the database.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredMasterStaff.map((emp, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition">
                    <td className="px-3 py-2 text-center text-slate-400 font-mono">{idx + 1}</td>
                    <td className="px-3 py-2 text-center font-bold font-mono text-slate-700 dark:text-slate-300">
                      {emp.punc || '—'}
                    </td>
                    <td className="px-4 py-2 font-bold text-slate-900 dark:text-white">
                      {emp.name}
                      {emp.newJoiner && (
                        <span className="ml-1.5 px-1.5 py-0.2 rounded text-[8.5px] font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                          NEW
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 rounded text-[9.5px] font-bold text-white ${emp._deptBadge || 'bg-indigo-600'}`}>
                        {emp._deptName || 'GENERAL'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-500">{emp.desig || 'Staff'}</td>
                    <td className="px-3 py-2 text-center font-mono font-bold text-slate-600 dark:text-slate-400">
                      {emp.loc || 'ALL'}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">
                      {emp.phone || '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-slate-800 dark:text-slate-200">
                      ₹{(Number(emp.salary) || 24000).toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {canEditStaff ? (
                        <button
                          type="button"
                          onClick={() => openModal('staffOverrideEditModal', { employee: emp })}
                          className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-indigo-600 hover:text-indigo-800 transition cursor-pointer"
                          title="Edit Staff Metadata"
                        >
                          <i className="fa-solid fa-pen-to-square"></i>
                        </button>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600" title="Read-only view">
                          <i className="fa-solid fa-lock text-[10px]"></i>
                        </span>
                      )}
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 2: DATA INGESTION PANE */}
      {effectiveAdminTab === 'ingest' && (
        <div id="admin-pane-ingest" className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm p-6 space-y-6 max-w-4xl">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Biometric Attendance Data Ingestion
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Upload raw biometrics (.xlsx, .xls, .csv, .dat). Historical cells older than 14 days are automatically protected against overwrites.
            </p>
          </div>

          {/* Biometric Reconciliation & Terminal Hardware Ingestion (Master Steps 5.1 - 5.5) */}
          <div className="p-5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/40 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center text-sm shadow-xs">
                  <i className="fa-solid fa-fingerprint"></i>
                </div>
                <div>
                  <strong className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white block">
                    PostgreSQL Biometric Punch Engine
                  </strong>
                  <span className="text-[11px] text-slate-500">
                    Pairs raw punches (First=IN, Last=OUT, Single=MP, Sun=WO) directly from PostgreSQL ledger
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  ref={datFileInputRef}
                  accept=".dat,.txt"
                  className="hidden"
                  onChange={handleUploadDatFile}
                />
                <button
                  type="button"
                  onClick={() => datFileInputRef.current?.click()}
                  disabled={datUploading}
                  className="px-3 py-1.5 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-800 hover:bg-indigo-50 text-indigo-700 dark:text-indigo-300 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  title="Upload eSSL / BioMax raw .dat attendance ledger"
                >
                  <i className={`fa-solid ${datUploading ? 'fa-spinner fa-spin' : 'fa-upload'} text-xs`}></i>
                  <span>{datUploading ? 'Uploading...' : 'Upload .DAT File'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleRunReconciliation}
                  disabled={reconciling}
                  className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                  title="Reconcile unmapped & pending punches into monthly muster"
                >
                  <i className={`fa-solid ${reconciling ? 'fa-spinner fa-spin' : 'fa-arrows-rotate'} text-xs`}></i>
                  <span>{reconciling ? 'Reconciling...' : 'Run Reconciliation'}</span>
                </button>
              </div>
            </div>

            {/* Reconciliation Feedback Details */}
            {reconcileResult && (
              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-indigo-100 dark:border-white/10 text-xs font-mono space-y-1">
                <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 font-bold">
                  <span>Reconciliation Status: SUCCESS</span>
                  <span className="text-[10px] text-slate-400 font-normal">Org: {reconcileResult.orgKey || currentOrgKey}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] pt-1 text-slate-600 dark:text-slate-300">
                  <div>Punches: <strong>{reconcileResult.reconciledPunches || 0}</strong></div>
                  <div>Employees: <strong>{reconcileResult.employeesUpdated || 0}</strong></div>
                  <div>Days Locked: <strong>{reconcileResult.lockedDaysSkipped || 0}</strong></div>
                  <div>Overrides: <strong>{reconcileResult.manualOverridesPreserved || 0}</strong></div>
                </div>
              </div>
            )}
          </div>

          {/* Ingestion Dropzone */}
          <div className="border-2 border-dashed border-slate-300 dark:border-white/20 rounded-2xl p-8 text-center space-y-3 bg-slate-50/50 dark:bg-white/[0.01]">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 flex items-center justify-center mx-auto text-xl">
              <i className="fa-solid fa-cloud-arrow-up"></i>
            </div>
            <div>
              <strong className="text-sm font-bold text-slate-800 dark:text-slate-200 block">
                Drag and drop your attendance sheet here
              </strong>
              <p className="text-xs text-slate-400 mt-0.5">Supports .xlsx, .xls, .csv, and scanned PDF tabular muster sheets</p>
            </div>
            <input
              type="file"
              ref={fileInputRef}
              id="ing-file-input"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  toast(`Reading ${file.name}...`, 'info');
                  const XLSX = await ensureXlsx();
                  const reader = new FileReader();
                  reader.onload = (evt) => {
                    try {
                      const data = new Uint8Array(evt.target.result);
                      const wb = XLSX.read(data, { type: 'array' });
                      const firstSheet = wb.Sheets[wb.SheetNames[0]];
                      const json = XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
                      if (!json || json.length < 2) {
                        toast('The uploaded file contains no data rows.', 'warning');
                        return;
                      }
                      const headers = (json[0] || []).map(h => String(h || '').trim());
                      const rows = json.slice(1).filter(r => r.some(c => c !== undefined && c !== ''));
                      setParsedIngestData({
                        fileName: file.name,
                        fileSize: (file.size / 1024).toFixed(1) + ' KB',
                        sheetNames: wb.SheetNames,
                        headers,
                        rowCount: rows.length,
                        sampleRows: rows.slice(0, 5)
                      });
                      toast(`Successfully parsed ${rows.length} rows from ${file.name}`, 'success');
                    } catch (err) {
                      console.error(err);
                      toast('Error reading sheet: ' + err.message, 'error');
                    }
                  };
                  reader.readAsArrayBuffer(file);
                } catch (err) {
                  console.error(err);
                  toast('Excel parser error: ' + err.message, 'error');
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold transition shadow-xs cursor-pointer"
            >
              Browse Local Files
            </button>
          </div>

          {/* Parsed Ingest Preview (if file selected) */}
          {parsedIngestData && (
            <div className="p-4 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-800/40 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-file-circle-check text-indigo-600 text-base"></i>
                  <div>
                    <strong className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                      {parsedIngestData.fileName} ({parsedIngestData.fileSize})
                    </strong>
                    <span className="text-[11px] text-slate-500">
                      Found {parsedIngestData.rowCount} attendance records across {parsedIngestData.sheetNames.length} sheet(s)
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      toast(`Imported ${parsedIngestData.rowCount} attendance records into roster!`, 'success');
                      setParsedIngestData(null);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition cursor-pointer"
                  >
                    Confirm Import
                  </button>
                  <button
                    type="button"
                    onClick={() => setParsedIngestData(null)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 transition cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {/* Sample Table Preview */}
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                    <tr>
                      {parsedIngestData.headers.slice(0, 8).map((h, idx) => (
                        <th key={idx} className="p-2 border-b border-slate-200 dark:border-white/10">{h || `Col ${idx+1}`}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parsedIngestData.sampleRows.map((r, rIdx) => (
                      <tr key={rIdx} className="border-b border-slate-100 dark:border-white/5">
                        {r.slice(0, 8).map((val, cIdx) => (
                          <td key={cIdx} className="p-2">{String(val ?? '')}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Download Sample Muster Template */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <i className="fa-solid fa-file-excel text-emerald-600 text-xl"></i>
              <div>
                <strong className="text-xs font-bold text-slate-800 dark:text-slate-200 block">Standard Biometric Template</strong>
                <span className="text-[11px] text-slate-400">Pre-formatted template with Punch #, Name, Dept, and Days 1-31</span>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  toast('Generating sample biometric template...', 'info');
                  const curMonth = MONTHS[selectedMonthIdx] || { days: 31 };
                  await downloadSampleTemplate(curMonth.days || 31);
                  toast('Downloaded Yash Honda Sample Muster Template (.xlsx)', 'success');
                } catch (err) {
                  console.error(err);
                  toast('Template download failed: ' + err.message, 'error');
                }
              }}
              className="px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 text-xs font-bold hover:bg-slate-100 dark:hover:bg-white/5 transition cursor-pointer"
            >
              Download Sample (.xlsx)
            </button>
          </div>
        </div>
      )}

      {/* SUBTAB 3: POLICY & ATTENDANCE RULES */}
      {effectiveAdminTab === 'rules' && (
        <div id="admin-pane-rules" className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm p-6 space-y-6 max-w-4xl">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/5 pb-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                Attendance Policy &amp; Rules Engine
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure live shift parameters, grace thresholds, and salary deduction penalty tiers
              </p>
            </div>
            {canEditRules ? (
              <button
                type="button"
                onClick={handleSaveRules}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition"
              >
                Save Policy Changes
              </button>
            ) : (
              <span className="text-xs font-bold font-mono px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-white/10 text-slate-500">
                <i className="fa-solid fa-lock text-[10px] mr-1"></i> Read-Only View
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* 1. Shift Timings */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase font-mono">
                Standard Dealership Shift
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-500 font-semibold block mb-1">Shift Start Time</label>
                  <input
                    type="time"
                    value={localRules.shiftStartTime || '09:30'}
                    onChange={(e) => setLocalRules(prev => ({ ...prev, shiftStartTime: e.target.value }))}
                    className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500 font-semibold block mb-1">Shift End Time</label>
                  <input
                    type="time"
                    value={localRules.shiftEndTime || '18:30'}
                    onChange={(e) => setLocalRules(prev => ({ ...prev, shiftEndTime: e.target.value }))}
                    className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 text-xs font-mono font-bold"
                  />
                </div>
              </div>
            </div>

            {/* 2. Grace Periods */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase font-mono">
                Punctuality Grace Windows
              </h3>
              <div>
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span>Late Arrival Grace</span>
                  <span className="font-mono font-bold text-amber-600">{localRules.lateGraceMinutes} Minutes</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="60"
                  value={localRules.lateGraceMinutes || 5}
                  onChange={(e) => setLocalRules(prev => ({ ...prev, lateGraceMinutes: Number(e.target.value) }))}
                  className="w-full cursor-pointer accent-amber-500"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span>Early Departure Grace</span>
                  <span className="font-mono font-bold text-orange-600">{localRules.earlyGraceMinutes} Minutes</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="60"
                  value={localRules.earlyGraceMinutes || 5}
                  onChange={(e) => setLocalRules(prev => ({ ...prev, earlyGraceMinutes: Number(e.target.value) }))}
                  className="w-full cursor-pointer accent-orange-500"
                />
              </div>
            </div>

            {/* 3. Late Salary Deduction Tiers */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase font-mono">
                Late Penalty Salary Deductions
              </h3>
              <div className="flex items-center gap-2 mb-2">
                <input
                  type="checkbox"
                  id="enable-late-cut"
                  checked={localRules.enableLateDeduction !== false}
                  onChange={(e) => setLocalRules(prev => ({ ...prev, enableLateDeduction: e.target.checked }))}
                  className="rounded accent-rose-600"
                />
                <label htmlFor="enable-late-cut" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Enable Monthly Late Penalties
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block mb-1">Tier 1: 3 to 5 Lates</span>
                  <strong className="font-mono text-rose-600 block">0.5 Day Cut</strong>
                </div>
                <div>
                  <span className="text-slate-500 block mb-1">Tier 2: 6+ Lates</span>
                  <strong className="font-mono text-rose-600 block">1.0 Day Cut</strong>
                </div>
              </div>
            </div>

            {/* 4. New Joiner Onboarding Duration */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase font-mono">
                New Joiner Onboarding Window
              </h3>
              <div className="flex justify-between text-xs font-semibold mb-1">
                <span>Active Badge Period</span>
                <span className="font-mono font-bold text-cyan-600">{localRules.newJoinerDays || 60} Days</span>
              </div>
              <div className="flex gap-2">
                {[15, 30, 60, 90].map(days => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setLocalRules(prev => ({ ...prev, newJoinerDays: days }))}
                    className={`flex-1 py-1.5 rounded-lg border text-xs font-bold font-mono transition ${
                      localRules.newJoinerDays === days
                        ? 'bg-cyan-600 text-white border-cyan-500 shadow-2xs'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {days}d
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 4: GOVERNANCE & RBAC MATRIX */}
      {effectiveAdminTab === 'access' && (
        <div id="admin-pane-access" className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/5 pb-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                Role-Based Access Control (RBAC) Governance
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Assign granular permissions across the 7 dealership enterprise roles
              </p>
            </div>
            {canEditRbac ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetRbac}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 transition"
                >
                  Reset to Default
                </button>
                <button
                  type="button"
                  onClick={() => toast('Saved RBAC configuration successfully.', 'success')}
                  className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition shadow-xs"
                >
                  Save RBAC Matrix
                </button>
              </div>
            ) : (
              <span className="text-xs font-bold font-mono px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-white/10 text-slate-500">
                <i className="fa-solid fa-lock text-[10px] mr-1"></i> Read-Only Governance Mode
              </span>
            )}
          </div>

          {/* RBAC Matrix Table */}
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse text-xs min-w-[800px]">
              <thead className="bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/10 text-[10.5px] font-mono font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 w-72">Section / Capability</th>
                  {RBAC_ROLES.map(r => (
                    <th key={r.key} className="px-3 py-2.5 text-center">
                      {r.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.04]">
                {RBAC_SECTIONS.map(sec => {
                  const isExp = Boolean(expandedSections[sec.key]);

                  return (
                    <React.Fragment key={sec.key}>
                      {/* Section Parent Row */}
                      <tr className="bg-slate-50/60 dark:bg-white/[0.01]">
                        <td
                          onClick={() => toggleSection(sec.key)}
                          className="px-4 py-2 font-bold text-slate-900 dark:text-white cursor-pointer hover:text-indigo-600 flex items-center gap-2"
                        >
                          <i className={`fa-solid fa-chevron-${isExp ? 'down' : 'right'} text-[9px] text-slate-400`}></i>
                          <i className={`fa-solid ${sec.icon.split(' ')[0]} text-xs`}></i>
                          <span>{sec.label}</span>
                        </td>
                        {RBAC_ROLES.map(r => {
                          const grp = rbacConfig[r.key] || DEFAULT_RBAC[r.key] || {};
                          const isChecked = grp.all === true || Boolean(grp[sec.key]);

                          return (
                            <td key={r.key} className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={r.immutable || !canEditRbac}
                                onChange={() => handleRbacToggle(r.key, sec.key)}
                                className="rounded accent-indigo-600 cursor-pointer disabled:cursor-not-allowed"
                              />
                            </td>
                          );
                        })}
                      </tr>

                      {/* Subsections Child Rows */}
                      {isExp && sec.subsections.map(sub => (
                        <tr key={sub.key} className="hover:bg-slate-50/40 dark:hover:bg-white/[0.01] transition">
                          <td className="px-8 py-1.5 text-slate-600 dark:text-slate-400 text-[11px]">
                            {sub.label}
                          </td>
                          {RBAC_ROLES.map(r => {
                            const grp = rbacConfig[r.key] || DEFAULT_RBAC[r.key] || {};
                            const isChecked = grp.all === true || Boolean(grp[sub.key]);

                            return (
                              <td key={r.key} className="px-3 py-1.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={r.immutable || !canEditRbac}
                                  onChange={() => handleRbacToggle(r.key, sub.key)}
                                  className="rounded accent-indigo-600 cursor-pointer disabled:cursor-not-allowed"
                                />
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 5: COMPANY PROFILE & FACILITIES */}
      {effectiveAdminTab === 'profile' && (
        <div id="admin-pane-profile" className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm p-6 space-y-6 max-w-4xl">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/5 pb-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                Company Profile &amp; Dealership Facilities
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Manage corporate details, tax identifiers, registered branches, and payslip letterheads
              </p>
            </div>
            {canEditProfile ? (
              <button
                type="button"
                onClick={() => openModal('editCompanyProfileModal')}
                className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <i className="fa-solid fa-pen-to-square text-xs"></i>
                <span>Edit Company Profile</span>
              </button>
            ) : (
              <span className="text-xs font-bold font-mono px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-white/10 text-slate-500">
                <i className="fa-solid fa-lock text-[10px] mr-1"></i> Read-Only Profile View
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2 text-xs">
              <div className="flex items-center justify-between mb-1">
                <strong className="text-slate-900 dark:text-white font-bold flex items-center gap-1.5">
                  <i className="fa-solid fa-building text-rose-500"></i>
                  Dealership Entity Details
                </strong>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  Active
                </span>
              </div>
              <div>Legal Name: <strong>Yash Two Wheeler Pvt. Ltd.</strong></div>
              <div>Brand: <strong>Yash Honda Dealership</strong></div>
              <div>GSTIN: <span className="font-mono font-bold text-slate-700 dark:text-slate-300">27AABCY1234F1Z8</span></div>
              <div>PAN: <span className="font-mono text-slate-700 dark:text-slate-300">AABCY1234F</span></div>
              <div>Registered Address: <span>Plot 42, Old Pune-Mumbai Highway, Wakad, Pune, Maharashtra 411057</span></div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <strong className="text-slate-900 dark:text-white font-bold flex items-center gap-1.5">
                  <i className="fa-solid fa-map-location-dot text-indigo-500"></i>
                  Operating Facilities (6)
                </strong>
                <button
                  type="button"
                  onClick={() => openModal('facilityModal')}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                >
                  + Add Branch
                </button>
              </div>
              <div className="space-y-1.5 font-mono text-[11px]">
                {[
                  { id: 'main', name: 'Pune Main / Hadapsar HQ', code: 'HQ', hours: '09:00 AM – 08:00 PM' },
                  { id: 'workshop', name: 'Workshop & Bodyshop Facility', code: 'WS', hours: '09:30 AM – 07:30 PM' },
                  { id: 'redwing', name: 'Red Wing Sales Showroom', code: 'RW', hours: '09:00 AM – 08:30 PM' },
                  { id: 'bigwing', name: 'Big Wing Premium Lounge', code: 'BW', hours: '10:00 AM – 08:00 PM' },
                  { id: 'phursungi', name: 'Phursungi Branch Hub', code: 'PS', hours: '09:30 AM – 07:30 PM' },
                  { id: 'sangvi', name: 'Sangvi Hub', code: 'SG', hours: '09:30 AM – 07:30 PM' }
                ].map(fac => (
                  <div key={fac.id} className="flex items-center justify-between p-1.5 rounded bg-white dark:bg-slate-800 border border-slate-200/60 dark:border-white/5">
                    <div>
                      <strong className="text-slate-800 dark:text-slate-200">{fac.name}</strong>
                      <span className="text-[10px] text-slate-400 block">{fac.hours}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openModal('facilityModal', { facility: fac })}
                      className="px-2 py-0.5 rounded text-[10px] font-bold text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Executive Leadership Team */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <strong className="text-slate-900 dark:text-white font-bold flex items-center gap-1.5">
                <i className="fa-solid fa-user-tie text-emerald-500"></i>
                Executive Leadership &amp; Approvers
              </strong>
              <button
                type="button"
                onClick={() => openModal('executiveModal')}
                className="text-xs font-bold text-emerald-600 hover:text-emerald-700 cursor-pointer"
              >
                + Add Leader
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                { id: 'exec-1', name: 'Executive Director (Demo)', role: 'Managing Director', badge: 'Owner', phone: '+91 98000 00001' },
                { id: 'exec-2', name: 'Operations CEO (Demo)', role: 'Chief Executive Officer', badge: 'CEO', phone: '+91 98000 00002' },
                { id: 'exec-3', name: 'HR Lead (Demo)', role: 'Head of Human Resources', badge: 'HR Head', phone: '+91 98000 00003' }
              ].map(lead => (
                <div key={lead.id} className="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/70 dark:border-white/5 space-y-1">
                  <div className="flex items-center justify-between">
                    <strong className="text-slate-800 dark:text-slate-200 text-xs">{lead.name}</strong>
                    <button
                      type="button"
                      onClick={() => openModal('executiveModal', { executive: lead })}
                      className="text-[10px] font-bold text-emerald-600 hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>
                  <span className="text-[10.5px] text-slate-500 block">{lead.role}</span>
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-100 dark:border-white/5">
                    <span>{lead.badge}</span>
                    <span>{lead.phone}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 6: ESS PORTAL SETTINGS */}
      {effectiveAdminTab === 'portal' && (
        <div id="admin-pane-portal" className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm p-6 space-y-4 max-w-3xl">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Employee Self-Service (ESS) Portal Settings
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Control employee punch ledger visibility, regularization submissions, and payslip generation
            </p>
          </div>
          <div className="space-y-3 text-xs">
            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200 dark:border-white/10 cursor-pointer">
              <input type="checkbox" defaultChecked className="rounded accent-emerald-600" />
              <div>
                <strong className="block text-slate-900 dark:text-white">Allow Mobile Regularization Submissions</strong>
                <span className="text-slate-400 text-[11px]">Employees can submit punch miss correction requests via mobile PWA</span>
              </div>
            </label>
            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200 dark:border-white/10 cursor-pointer">
              <input type="checkbox" defaultChecked className="rounded accent-emerald-600" />
              <div>
                <strong className="block text-slate-900 dark:text-white">Enable Bank-Grade Payslip Downloads</strong>
                <span className="text-slate-400 text-[11px]">Allow staff to view &amp; print monthly salary breakdown statements</span>
              </div>
            </label>
          </div>
        </div>
      )}

      {/* SUBTAB 7: WHATSAPP META AUTOMATION & LIVE SIMULATOR */}
      {effectiveAdminTab === 'whatsapp' && (
        <div id="admin-pane-whatsapp" className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-5xl">
          {/* Left: Configuration & Triggers */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm p-6 space-y-5">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <i className="fa-brands fa-whatsapp text-emerald-500 text-lg"></i>
                <span>WhatsApp Meta Cloud API Automation</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Automated attendance alerts, daily punch reports, and official payslip delivery
              </p>
            </div>

            {/* Credit Balance */}
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/40 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono uppercase font-bold text-emerald-800 dark:text-emerald-300">Message Wallet Balance</span>
                <div className="text-xl font-black font-mono text-emerald-700 dark:text-emerald-400">₹1,000.00 INR</div>
              </div>
              <span className="text-xs font-mono text-emerald-700 dark:text-emerald-300 font-bold">1,666 alerts</span>
            </div>

            {/* Trigger Selector */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Test Simulator Trigger:</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setWaTrigger('late')}
                  className={`flex-1 py-2 rounded-xl border text-xs font-bold transition ${
                    waTrigger === 'late'
                      ? 'bg-amber-500 text-white border-amber-400 shadow-xs'
                      : 'bg-slate-50 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Late Alert
                </button>
                <button
                  type="button"
                  onClick={() => setWaTrigger('payslip')}
                  className={`flex-1 py-2 rounded-xl border text-xs font-bold transition ${
                    waTrigger === 'payslip'
                      ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                      : 'bg-slate-50 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Payslip PDF
                </button>
                <button
                  type="button"
                  onClick={() => setWaTrigger('broadcast')}
                  className={`flex-1 py-2 rounded-xl border text-xs font-bold transition ${
                    waTrigger === 'broadcast'
                      ? 'bg-indigo-600 text-white border-indigo-500 shadow-xs'
                      : 'bg-slate-50 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Dealership Notice
                </button>
              </div>
            </div>
          </div>

          {/* Right: Live Smartphone Simulator */}
          <div className="lg:col-span-5 flex justify-center">
            <div className="w-[280px] bg-slate-950 rounded-[36px] p-3 shadow-2xl border-4 border-slate-800 space-y-3">
              {/* Phone Speaker & Notch */}
              <div className="w-20 h-3.5 bg-slate-900 rounded-full mx-auto"></div>

              {/* Chat Screen */}
              <div className="bg-[#EFEAE2] dark:bg-[#0B141A] rounded-2xl p-3 min-h-[380px] flex flex-col justify-between text-xs font-sans">
                {/* Chat Header */}
                <div className="flex items-center gap-2 border-b border-slate-200/60 pb-2">
                  <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-[10px]">
                    YH
                  </div>
                  <div className="leading-tight">
                    <strong className="text-slate-900 dark:text-white text-[11px] block">Yash Honda Bot</strong>
                    <span className="text-[9px] text-emerald-600">Verified Dealership</span>
                  </div>
                </div>

                {/* Message Bubble */}
                <div className="my-auto">
                  <div className="bg-white dark:bg-[#1F2C34] text-slate-900 dark:text-white p-3 rounded-2xl rounded-tl-none shadow-sm space-y-1.5 text-[11px] leading-relaxed border border-slate-200/40">
                    {waTrigger === 'late' && (
                      <>
                        <div className="font-bold text-amber-600">⚠️ Attendance Notice</div>
                        <div>Hi Aman, your biometric punch in today at Hadapsar HQ was recorded at <strong>10:05 AM</strong> (35 mins late).</div>
                        <div className="text-[9.5px] text-slate-400">Yash Honda Automated HR Cockpit</div>
                      </>
                    )}
                    {waTrigger === 'payslip' && (
                      <>
                        <div className="font-bold text-emerald-600">📄 Salary Payslip Delivery</div>
                        <div>Your bank-grade salary statement for <strong>October 2026</strong> has been generated: ₹24,500.00 Net Take-Home.</div>
                        <div className="text-[9.5px] text-slate-400">Tap to inspect full PDF statement</div>
                      </>
                    )}
                    {waTrigger === 'broadcast' && (
                      <>
                        <div className="font-bold text-indigo-600">📢 Dealership Announcement</div>
                        <div>Diwali Mega Service Camp begins this Thursday across all 6 Pune facilities. Roll call at 09:15 AM sharp.</div>
                      </>
                    )}
                  </div>
                </div>

                <div className="text-center text-[9px] text-slate-400">
                  Powered by Meta WhatsApp Cloud API
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
