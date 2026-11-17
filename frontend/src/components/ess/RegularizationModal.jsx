// Employee Regularization Request Modal matching dashboard-v1.html lines 3087-3190

import React, { useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { YASH_DEPT_MATRIX_REQUESTS_KEY } from '../../utils/constants';

export default function RegularizationModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { currentActiveDay } = useOrgStore();

  const emp = activeModal?.payload?.employee;

  const [dateNum, setDateNum] = useState(currentActiveDay);
  const [punchInTime, setPunchInTime] = useState('09:30');
  const [punchOutTime, setPunchOutTime] = useState('18:30');
  const [status, setStatus] = useState('P');
  const [reason, setReason] = useState('');

  if (activeModal?.id !== 'regularizationModal' || !emp) return null;

  const handleSubmit = () => {
    if (!reason.trim()) {
      toast('Please enter the reason for punch regularization.', 'error');
      return;
    }

    const newReq = {
      id: 'REG-' + Date.now().toString().slice(-6),
      empKey: emp.empKey || ('punc_' + emp.punc),
      empName: emp.name,
      dayNum: dateNum,
      requestedCode: status,
      inTime: punchInTime,
      outTime: punchOutTime,
      reason,
      status: 'pending',
      createdAt: new Date().toISOString()
    };

    try {
      const stored = localStorage.getItem(YASH_DEPT_MATRIX_REQUESTS_KEY);
      const list = stored ? JSON.parse(stored) : [];
      list.push(newReq);
      localStorage.setItem(YASH_DEPT_MATRIX_REQUESTS_KEY, JSON.stringify(list));
      toast(`Regularization request #${newReq.id} submitted to management.`, 'success');
      closeModal();
    } catch {
      toast('Failed to submit request', 'error');
    }
  };

  return (
    <div
      id="modal-employee-regularization"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-amber-400 text-slate-950 flex items-center justify-center font-bold text-xs">
              <i className="fa-solid fa-clock-rotate-left"></i>
            </div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Punch Regularization Request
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
            <label className="text-slate-500 font-semibold block mb-1">Employee</label>
            <strong className="text-slate-900 dark:text-white font-bold block">{emp.name} (Punch #{emp.punc || '—'})</strong>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-slate-500 font-semibold block mb-1">Day of Month</label>
              <input
                type="number"
                min="1"
                max="31"
                value={dateNum}
                onChange={(e) => setDateNum(Number(e.target.value))}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-slate-500 font-semibold block mb-1">Target Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 font-bold font-mono"
              >
                <option value="P">P (Present)</option>
                <option value="HD">HD (Half Day)</option>
                <option value="FILD">FILD (Field Visit)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-slate-500 font-semibold block mb-1">Actual In-Time</label>
              <input
                type="time"
                value={punchInTime}
                onChange={(e) => setPunchInTime(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="text-slate-500 font-semibold block mb-1">Actual Out-Time</label>
              <input
                type="time"
                value={punchOutTime}
                onChange={(e) => setPunchOutTime(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 font-mono"
              />
            </div>
          </div>

          <div>
            <label className="text-slate-500 font-semibold block mb-1">Reason for Punch Exception</label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Biometric machine failed to detect thumbprint at service bay..."
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl p-2.5 text-slate-900 dark:text-white"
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
            className="px-4 py-2 rounded-xl bg-amber-400 text-slate-950 font-bold hover:bg-amber-300 shadow-xs"
          >
            Submit for Approval
          </button>
        </div>
      </div>
    </div>
  );
}
