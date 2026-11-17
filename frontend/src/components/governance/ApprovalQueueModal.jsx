// Matrix Approval Governance Queue Modal matching dashboard-v1.html lines 2402-2495

import React, { useState, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { YASH_DEPT_MATRIX_REQUESTS_KEY } from '../../utils/constants';

export default function ApprovalQueueModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { updateCellPunch } = useOrgStore();
  const { currentUser } = useAuth();

  const [requests, setRequests] = useState([]);
  const [activeTab, setActiveTab] = useState('queue'); // 'queue' | 'archive'

  useEffect(() => {
    try {
      const stored = localStorage.getItem(YASH_DEPT_MATRIX_REQUESTS_KEY);
      if (stored) {
        setRequests(JSON.parse(stored));
      }
    } catch {}
  }, [activeModal]);

  if (activeModal?.id !== 'approvalModal') return null;

  const saveRequests = (newList) => {
    setRequests(newList);
    try {
      localStorage.setItem(YASH_DEPT_MATRIX_REQUESTS_KEY, JSON.stringify(newList));
    } catch {}
  };

  const handleApprove = (req) => {
    updateCellPunch(req.empKey, req.dayNum, req.requestedCode);
    const updated = requests.map(r => r.id === req.id ? { ...r, status: 'approved', approvedBy: currentUser?.name || 'Admin', resolvedAt: new Date().toISOString() } : r);
    saveRequests(updated);
    toast(`Approved Change Request #${req.id} for ${req.empName}`, 'success');
  };

  const handleReject = (req) => {
    const updated = requests.map(r => r.id === req.id ? { ...r, status: 'rejected', rejectedBy: currentUser?.name || 'Admin', resolvedAt: new Date().toISOString() } : r);
    saveRequests(updated);
    toast(`Rejected Change Request #${req.id}`, 'info');
  };

  const pendingList = requests.filter(r => r.status === 'pending');
  const archiveList = requests.filter(r => r.status !== 'pending');

  return (
    <div
      id="dept-matrix-approval-modal"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between shrink-0 bg-slate-50 dark:bg-white/[0.02]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-bold text-xs">
              <i className="fa-solid fa-stamp"></i>
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">
                Change Request Approval Governance
              </h3>
              <span className="text-[10px] font-mono text-slate-400">
                Authorized Role: <strong className="text-amber-600 uppercase">{currentUser?.role || 'Admin'}</strong>
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-7 h-7 rounded-xl hover:bg-slate-200 dark:hover:bg-white/10 flex items-center justify-center text-slate-400"
          >
            ✕
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="flex border-b border-slate-100 dark:border-white/5 px-5 bg-white dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`py-2.5 px-4 text-xs font-bold border-b-2 transition ${
              activeTab === 'queue'
                ? 'border-amber-500 text-amber-600'
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            Pending Requests ({pendingList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('archive')}
            className={`py-2.5 px-4 text-xs font-bold border-b-2 transition ${
              activeTab === 'archive'
                ? 'border-amber-500 text-amber-600'
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            Archive Log ({archiveList.length})
          </button>
        </div>

        {/* Content Body */}
        <div className="p-4 overflow-y-auto custom-scrollbar space-y-2 flex-1">
          {activeTab === 'queue' && (
            <>
              {pendingList.map(req => (
                <div
                  key={req.id}
                  className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{req.empName}</span>
                      <span className="font-mono text-[10px] px-2 py-0.2 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        Day {req.dayNum} &bull; {req.oldCode} &rarr; {req.requestedCode}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 italic">"{req.reason}"</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleReject(req)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-rose-600 font-bold hover:bg-rose-50 text-xs transition"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApprove(req)}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 text-xs transition shadow-xs"
                    >
                      Approve
                    </button>
                  </div>
                </div>
              ))}
              {pendingList.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-400">
                  <i className="fa-solid fa-circle-check text-emerald-500 text-xl mb-2 block"></i>
                  Zero pending attendance regularization requests in queue.
                </div>
              )}
            </>
          )}

          {activeTab === 'archive' && (
            <div className="space-y-2">
              {archiveList.map(req => (
                <div
                  key={req.id}
                  className="p-3 rounded-xl bg-slate-50/60 dark:bg-white/[0.01] border border-slate-200/60 dark:border-white/5 flex items-center justify-between text-xs"
                >
                  <div>
                    <strong>{req.empName}</strong> &bull; Day {req.dayNum} ({req.requestedCode})
                    <div className="text-[10px] text-slate-400">"{req.reason}"</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                    req.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                  }`}>
                    {req.status}
                  </span>
                </div>
              ))}
              {archiveList.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-400">No archived history yet.</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
