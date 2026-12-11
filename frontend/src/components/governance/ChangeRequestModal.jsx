// Matrix Change Request Draft Modal matching dashboard-v1.html lines 2274-2400

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { YASH_DEPT_MATRIX_REQUESTS_KEY } from '../../utils/constants';

export default function ChangeRequestModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { allRosterEmployees, currentActiveDay } = useOrgStore();

  const [selectedStaff, setSelectedStaff] = useState('');
  const [dayNum, setDayNum] = useState(currentActiveDay);
  const [requestedCode, setRequestedCode] = useState('P');
  const [reason, setReason] = useState('');

  if (activeModal?.id !== 'changeRequestModal') return null;

  const handleSubmit = () => {
    if (!selectedStaff) {
      toast('Please select an employee.', 'error');
      return;
    }
    if (!reason.trim()) {
      toast('Please enter a business justification reason.', 'error');
      return;
    }

    const emp = allRosterEmployees.find(e => String(e.punc) === selectedStaff || e.name === selectedStaff);
    const newReq = {
      id: 'REQ-' + Date.now().toString().slice(-6),
      empKey: emp ? (emp.empKey || 'punc_' + emp.punc) : selectedStaff,
      empName: emp ? emp.name : selectedStaff,
      dayNum,
      oldCode: (emp && emp.days && emp.days[String(dayNum)]) || 'A',
      requestedCode,
      reason,
      status: 'pending',
      createdAt: new Date().toISOString()
    };

    try {
      const stored = localStorage.getItem(YASH_DEPT_MATRIX_REQUESTS_KEY);
      const list = stored ? JSON.parse(stored) : [];
      list.push(newReq);
      localStorage.setItem(YASH_DEPT_MATRIX_REQUESTS_KEY, JSON.stringify(list));
      toast(`Submitted Change Request #${newReq.id} for approval.`, 'success');
      closeModal();
    } catch (e) {
      toast('Failed to save change request', 'error');
    }
  };

  return (
    <div
      id="dept-matrix-change-request-modal"
      style={{ zIndex: 9999 }}
      className="fixed inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div style={{ maxHeight: '90dvh' }} className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 p-6 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 flex items-center justify-center text-xs">
              <i className="fa-solid fa-pen-to-square"></i>
            </div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Request Attendance Regularization (CR)
            </h3>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-7 h-7 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center text-slate-400"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="text-slate-600 dark:text-slate-400 font-semibold block mb-1">Select Employee</label>
            <select
              value={selectedStaff}
              onChange={(e) => setSelectedStaff(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="">-- Choose Staff Member --</option>
              {allRosterEmployees.map((e, idx) => (
                <option key={idx} value={String(e.punc || e.name)}>
                  {e.name} (Punch #{e.punc || '—'}) - {e._deptName || 'General'}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-slate-600 dark:text-slate-400 font-semibold block mb-1">Day of Month</label>
              <input
                type="number"
                min="1"
                max="31"
                placeholder="1"
                value={dayNum === 0 || dayNum === '' || dayNum == null ? '' : dayNum}
                onChange={(e) => setDayNum(e.target.value === '' ? '' : Number(e.target.value))}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-slate-600 dark:text-slate-400 font-semibold block mb-1">Target Status</label>
              <select
                value={requestedCode}
                onChange={(e) => setRequestedCode(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 font-bold font-mono"
              >
                <option value="P">P (Present)</option>
                <option value="HD">HD (Half Day)</option>
                <option value="WO">WO (Weekly Off)</option>
                <option value="LT-10">LT-10 (Late 10m)</option>
                <option value="FILD">FILD (On Field)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-slate-600 dark:text-slate-400 font-semibold block mb-1">Reason / Justification</label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Biometric machine punch missed due to outdoor test drive / client delivery..."
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl p-3 text-slate-900 dark:text-white focus:outline-none"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-white/10">
          <button
            type="button"
            onClick={closeModal}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
          >
            Submit Request
          </button>
        </div>
      </div>
    </div>
  );
}
