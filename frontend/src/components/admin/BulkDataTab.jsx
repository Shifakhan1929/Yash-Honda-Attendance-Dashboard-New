import React, { useState, useRef } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import {
  downloadEmployeeBulkTemplate,
  previewEmployeeBulkUpload,
  confirmEmployeeBulkUpload
} from '../../api/apiClient';

export default function BulkDataTab() {
  const { currentOrgKey, allRosterEmployees, reloadFromCloud } = useOrgStore();
  const { currentUser } = useAuth();
  const { toast } = useModal();

  const fileInputRef = useRef(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [fileBase64, setFileBase64] = useState('');
  const [previewData, setPreviewData] = useState(null);
  const [uploadResult, setUploadResult] = useState(null);

  const userRole = String(currentUser?.role || '').toLowerCase();
  const canManageBulk = ['owner', 'admin', 'ceo', 'super_admin'].includes(userRole);

  const handleDownloadTemplate = async () => {
    setIsDownloading(true);
    try {
      await downloadEmployeeBulkTemplate(currentOrgKey || 'yashhonda');
      toast('Employee Master Template downloaded with existing staff pre-filled.', 'success');
    } catch (err) {
      toast(err.message || 'Failed to download template.', 'error');
    } finally {
      setIsDownloading(false);
    }
  };

  const processSelectedFile = async (file) => {
    if (!file) return;
    const lowerName = String(file.name || '').toLowerCase();
    if (!lowerName.endsWith('.xlsx')) {
      toast('Please upload a valid .xlsx Excel workbook generated from the Master Template.', 'error');
      return;
    }

    setSelectedFileName(file.name);
    setUploadResult(null);
    setIsParsing(true);

    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(file);
      });

      setFileBase64(base64);
      const res = await previewEmployeeBulkUpload({
        orgKey: currentOrgKey || 'yashhonda',
        fileBase64: base64,
        fileName: file.name
      });

      if (!res || !res.ok) {
        setPreviewData(null);
        toast(res?.error || 'Could not parse uploaded Excel file.', 'error');
        return;
      }

      setPreviewData(res);
      if (res.errors?.length > 0) {
        toast(`Found ${res.errors.length} row(s) with validation errors. Please fix them before importing.`, 'warning');
      } else {
        toast(`Validated ${res.summary?.valid || 0} employee row(s) ready for import.`, 'success');
      }
    } catch (err) {
      setPreviewData(null);
      toast(err.message || 'Failed to validate Excel file.', 'error');
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileInputChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
  };

  const handleConfirmImport = async () => {
    if (!previewData || !fileBase64) return;
    if ((previewData.errors || []).length > 0) {
      toast('Resolve all validation errors in the Excel sheet before confirming import.', 'error');
      return;
    }

    setIsUploading(true);
    try {
      const res = await confirmEmployeeBulkUpload({
        orgKey: currentOrgKey || 'yashhonda',
        fileBase64
      });

      if (!res || !res.ok) {
        toast(res?.error || 'Bulk import failed.', 'error');
        return;
      }

      setUploadResult(res);
      toast(
        `Imported ${res.summary?.valid || 0} employee record(s) (${res.summary?.newCount || 0} new, ${res.summary?.updateCount || 0} updated).`,
        'success'
      );
      if (typeof reloadFromCloud === 'function') {
        await reloadFromCloud();
      }
    } catch (err) {
      toast(err.message || 'Bulk import failed.', 'error');
    } finally {
      setIsUploading(false);
    }
  };

  const handleReset = () => {
    setSelectedFileName('');
    setFileBase64('');
    setPreviewData(null);
    setUploadResult(null);
  };

  const summary = previewData?.summary || null;
  const errors = previewData?.errors || [];
  const validRows = previewData?.validRows || [];
  const hasBlockingErrors = errors.length > 0;
  const canConfirm = Boolean(previewData) && !hasBlockingErrors && validRows.length > 0 && !isUploading && canManageBulk;

  return (
    <div id="admin-pane-bulk-data" className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6 pb-20 space-y-5">
      {/* Header Banner */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-red-200/80 border-t-4 border-t-red-600 p-5 md:p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-red-50 text-red-700 text-[11px] font-bold border border-red-200 mb-2">
            <i className="fa-solid fa-file-excel"></i>
            <span>BULK DATA MASTER SYNC</span>
          </div>
          <h2 className="text-lg md:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Bulk Employee Master Template &amp; Validated Upload
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Download the pre-filled Excel workbook containing all current &amp; biometric machine-synced employees (
            <span className="font-bold text-slate-800 dark:text-slate-200">{(allRosterEmployees || []).length}</span>{' '}
            active roster records), complete missing departments/designations/shifts, and upload back with strict pre-import validation.
          </p>
        </div>

        {!canManageBulk && (
          <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
            View-only: Only Owner or Admin can commit bulk imports.
          </div>
        )}
      </div>

      {/* Step 1 & Step 2 Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Step 1 Card: Download Master Template */}
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-red-200/70 p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-2xl bg-red-600 text-white font-extrabold text-sm flex items-center justify-center shadow-sm">
                1
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Download Master Template (.xlsx)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Pre-filled with machine-synced &amp; existing employees + dropdown validations
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-red-50/60 border border-red-100 p-3.5 text-xs text-slate-700 space-y-1.5">
              <div className="font-bold text-red-800 flex items-center gap-1.5">
                <i className="fa-solid fa-circle-info"></i>
                <span>What&apos;s inside the workbook:</span>
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-600">
                <li>
                  All existing &amp; newly auto-created machine employees (<code className="text-red-700 font-semibold">Employee_&lt;PIN&gt;</code>) are pre-populated so you don&apos;t re-type Punch IDs.
                </li>
                <li>
                  Native Excel dropdowns for <strong>Location</strong>, <strong>Department</strong>, <strong>Designation</strong>, <strong>Shift</strong>, and <strong>Status</strong>.
                </li>
                <li>
                  25 formatted blank rows at the bottom for adding brand-new employees.
                </li>
              </ul>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadTemplate}
            disabled={isDownloading}
            className="w-full py-2.5 px-4 rounded-xl text-xs font-bold text-white transition active:scale-[0.99] cursor-pointer flex items-center justify-center gap-2 disabled:opacity-60"
            style={{
              background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
              boxShadow: '0 4px 14px rgba(220,38,38,0.22)'
            }}
          >
            <i className={`fa-solid ${isDownloading ? 'fa-spinner fa-spin' : 'fa-download'}`}></i>
            <span>{isDownloading ? 'Generating Workbook...' : 'Download Master Template'}</span>
          </button>
        </div>

        {/* Step 2 Card: Upload Filled Template */}
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-red-200/70 p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-2xl bg-slate-900 text-white font-extrabold text-sm flex items-center justify-center shadow-sm">
                2
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Upload Completed Excel File
                </h3>
                <p className="text-[11px] text-slate-500">
                  Drag &amp; drop or browse your <code className="font-semibold">.xlsx</code> file to validate before saving
                </p>
              </div>
            </div>

            {selectedFileName && (
              <button
                type="button"
                onClick={handleReset}
                className="text-[11px] font-bold text-red-600 hover:text-red-700 px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition flex flex-col items-center justify-center gap-2 min-h-[146px] ${
              isDragging
                ? 'border-red-500 bg-red-50/70'
                : 'border-slate-300 hover:border-red-400 bg-slate-50/60 hover:bg-red-50/30'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-white border border-red-200 text-red-600 flex items-center justify-center shadow-sm">
              <i className={`fa-solid ${isParsing ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-up'} text-lg`}></i>
            </div>
            <div className="text-xs font-bold text-slate-800">
              {isParsing
                ? 'Parsing & validating rows...'
                : selectedFileName
                  ? `Selected: ${selectedFileName}`
                  : 'Drop Employee_Master_Template.xlsx here or click to browse'}
            </div>
            <div className="text-[11px] text-slate-500">
              Checks Punch IDs, duplicates, 10-digit phones, email format &amp; YYYY-MM-DD dates
            </div>
          </div>
        </div>
      </div>

      {/* Upload Success Banner */}
      {uploadResult && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <i className="fa-solid fa-check"></i>
            </div>
            <div>
              <div className="text-xs font-extrabold text-emerald-900">
                Bulk Import Completed Successfully
              </div>
              <div className="text-[11px] text-emerald-800">
                Saved {uploadResult.summary?.valid || 0} employee(s): {uploadResult.summary?.newCount || 0} created,{' '}
                {uploadResult.summary?.updateCount || 0} updated. Historical biometric attendance logs were preserved.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Pre-Upload Summary, Errors & Preview Table */}
      {previewData && (
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-red-200/80 p-5 shadow-sm space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-800">
                Total Rows: {summary?.total || 0}
              </span>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                Valid: {summary?.valid || 0} ({summary?.newCount || 0} New, {summary?.updateCount || 0} Updates)
              </span>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold border ${
                  hasBlockingErrors
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : 'bg-slate-50 text-slate-500 border-slate-200'
                }`}
              >
                Errors: {summary?.invalid || 0}
              </span>
            </div>

            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={!canConfirm}
              className="px-5 py-2.5 rounded-xl text-xs font-extrabold text-white transition active:scale-[0.98] cursor-pointer flex items-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed"
              style={{
                background: hasBlockingErrors
                  ? '#94A3B8'
                  : 'linear-gradient(135deg, #DC2626, #B91C1C)',
                boxShadow: hasBlockingErrors ? 'none' : '0 4px 12px rgba(220,38,38,0.25)'
              }}
            >
              <i className={`fa-solid ${isUploading ? 'fa-spinner fa-spin' : 'fa-database'}`}></i>
              <span>
                {isUploading
                  ? 'Importing...'
                  : hasBlockingErrors
                    ? 'Fix Errors to Import'
                    : `Confirm & Import (${validRows.length})`}
              </span>
            </button>
          </div>

          {/* Blocking Errors Table */}
          {errors.length > 0 && (
            <div className="rounded-2xl border border-red-200 bg-red-50/40 overflow-hidden">
              <div className="px-4 py-2.5 bg-red-100/70 border-b border-red-200 text-xs font-extrabold text-red-800 flex items-center gap-2">
                <i className="fa-solid fa-triangle-exclamation"></i>
                <span>Validation Errors ({errors.length} row(s) blocked)</span>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left text-xs">
                  <thead className="bg-red-50 text-red-700 font-bold border-b border-red-100">
                    <tr>
                      <th className="py-2 px-3">Excel Row</th>
                      <th className="py-2 px-3">Employee ID</th>
                      <th className="py-2 px-3">Full Name</th>
                      <th className="py-2 px-3">Validation Issues</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-100 bg-white">
                    {errors.map((errItem, idx) => (
                      <tr key={`${errItem.rowNumber}-${idx}`} className="hover:bg-red-50/40">
                        <td className="py-2 px-3 font-bold text-slate-700">Row {errItem.rowNumber}</td>
                        <td className="py-2 px-3 font-mono text-slate-700">{errItem.employeeId || '-'}</td>
                        <td className="py-2 px-3 text-slate-800">{errItem.fullName || '-'}</td>
                        <td className="py-2 px-3 text-red-700 font-semibold">
                          {(errItem.errors || []).join(' | ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Valid Rows Preview Table */}
          {validRows.length > 0 && (
            <div className="rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-extrabold text-slate-700 flex items-center justify-between">
                <span>Preview of Validated Records ({validRows.length})</span>
                <span className="text-[11px] font-medium text-slate-500">Showing up to first 100 rows</span>
              </div>
              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Punch ID</th>
                      <th className="py-2 px-3">Full Name</th>
                      <th className="py-2 px-3">Location</th>
                      <th className="py-2 px-3">Department</th>
                      <th className="py-2 px-3">Designation</th>
                      <th className="py-2 px-3">Shift</th>
                      <th className="py-2 px-3">Phone</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validRows.slice(0, 100).map((row) => (
                      <tr key={row.rowNumber} className="hover:bg-slate-50">
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              row.actionType === 'update'
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {row.actionType === 'update' ? 'Update' : 'New'}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono font-bold text-slate-800">{row.employeeId}</td>
                        <td className="py-2 px-3 font-semibold text-slate-900">{row.fullName}</td>
                        <td className="py-2 px-3 text-slate-600">{row.location || '-'}</td>
                        <td className="py-2 px-3 text-slate-600">{row.department || '-'}</td>
                        <td className="py-2 px-3 text-slate-600">{row.designation || '-'}</td>
                        <td className="py-2 px-3 text-slate-600">{row.shift || '-'}</td>
                        <td className="py-2 px-3 text-slate-600">{row.phone || '-'}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              row.status === 'Inactive'
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {row.status || 'Active'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
