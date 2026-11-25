// Matrix Approval Governance Queue Modal matching dashboard-v1.html lines 2402-2495 & reference UI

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

  const isOpen = activeModal?.id === 'approvalModal';

  useEffect(() => {
    try {
      const stored =
        localStorage.getItem(YASH_DEPT_MATRIX_REQUESTS_KEY) ||
        localStorage.getItem('YASH_DEPT_MATRIX_REQUESTS_V1');
      if (stored) {
        setRequests(JSON.parse(stored));
      }
    } catch {}
  }, [activeModal]);

  // Handle Escape key to close modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeModal]);

  if (!isOpen) return null;

  const rawRole = currentUser?.role || 'Admin';
  const userRole = rawRole.charAt(0).toUpperCase() + rawRole.slice(1).toLowerCase();
  const isExecutive = ['ceo', 'owner', 'superadmin'].includes(String(rawRole).toLowerCase());

  const saveRequests = (newList) => {
    setRequests(newList);
    try {
      localStorage.setItem(YASH_DEPT_MATRIX_REQUESTS_KEY, JSON.stringify(newList));
      localStorage.setItem('YASH_DEPT_MATRIX_REQUESTS_V1', JSON.stringify(newList));
    } catch {}
  };

  const handleApprove = (req) => {
    updateCellPunch(req.empKey, req.dayNum || req.day, req.requestedCode || req.newStatus);
    const updated = requests.map(r =>
      r.id === req.id
        ? {
            ...r,
            status: 'approved',
            approvedBy: currentUser?.name || 'Admin',
            resolvedAt: new Date().toISOString()
          }
        : r
    );
    saveRequests(updated);
    toast(`Approved Change Request #${req.id} for ${req.candidateName || req.empName}`, 'success');
  };

  const handleReject = (req) => {
    const updated = requests.map(r =>
      r.id === req.id
        ? {
            ...r,
            status: 'rejected',
            rejectedBy: currentUser?.name || 'Admin',
            resolvedAt: new Date().toISOString()
          }
        : r
    );
    saveRequests(updated);
    toast(`Rejected Change Request #${req.id}`, 'info');
  };

  const isPending = (r) => String(r.status || '').toLowerCase() === 'pending';
  const pendingList = requests.filter(isPending);
  const archiveList = requests.filter((r) => !isPending(r));

  return (
    <div
      id="dept-matrix-approval-modal"
      onClick={closeModal}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-4xl bg-white dark:bg-[#0E131F] rounded-3xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden flex flex-col max-h-[90vh] animate-popover"
      >
        {/* Top Header Bar */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between shrink-0 bg-white dark:bg-[#0E131F]">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300/60 dark:border-amber-700/50 text-amber-600 dark:text-amber-400 flex items-center justify-center text-base font-bold shadow-2xs shrink-0">
              <i className="fa-solid fa-clipboard-check"></i>
            </span>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <span>Attendance Approvals</span>
                <span
                  id="modal-approval-active-role-badge"
                  className="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/10"
                >
                  Role: {userRole}
                </span>
              </h3>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 font-medium mt-0.5">
                Approvals &amp; 60-day archive
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Tab Switcher (Approval Queue vs 2-Month Archive) */}
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-white/5 p-1 rounded-2xl border border-slate-200/80 dark:border-white/10">
              <button
                type="button"
                id="tab-btn-queue"
                onClick={() => setActiveTab('queue')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'queue'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-inbox text-amber-500 text-[11px]"></i>
                <span>Approval Queue</span>
                <span
                  id="tab-queue-count-badge"
                  className={`px-1.5 py-0.2 rounded-full font-mono text-[9.5px] font-bold ${
                    activeTab === 'queue'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-200 dark:bg-white/15 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {pendingList.length}
                </span>
              </button>
              <button
                type="button"
                id="tab-btn-archive"
                onClick={() => setActiveTab('archive')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'archive'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-box-archive text-indigo-500 text-[11px]"></i>
                <span>2-Month Archive</span>
                <span
                  id="tab-archive-count-badge"
                  className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] bg-slate-200 dark:bg-white/15 text-slate-700 dark:text-slate-300 font-bold"
                >
                  {archiveList.length}
                </span>
              </button>
            </div>

            {/* Close Button */}
            <button
              type="button"
              onClick={closeModal}
              className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition cursor-pointer ml-1"
              title="Close (Esc)"
            >
              <i className="fa-solid fa-xmark text-sm"></i>
            </button>
          </div>
        </div>

        {/* Active Persona Authority Notice Ribbon */}
        <div
          id="modal-authority-ribbon"
          className="px-6 py-2.5 bg-indigo-50/70 dark:bg-indigo-950/30 border-b border-indigo-100/80 dark:border-indigo-900/40 flex items-center justify-between text-[11px] text-indigo-900 dark:text-indigo-200"
        >
          <div className="flex items-center gap-2">
            <i className="fa-solid fa-shield-halved text-indigo-600 dark:text-indigo-400 text-xs"></i>
            <span id="modal-authority-message">
              {isExecutive
                ? 'Executive authority active: Direct Approval, Rejection & Ledger Override permitted.'
                : 'Admin View: Read-only governance ledger. Approvals require CEO, Owner, or Appointed Approvers.'}
            </span>
          </div>
          <span
            id="modal-reopen-status-tag"
            className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400 font-semibold"
          >
            {isExecutive ? 'CEO / Owner exclusive' : 'Reopen: CEO/Owner Exclusive (Locked)'}
          </span>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-4">
          {/* VIEW 1: ACTIVE APPROVAL QUEUE */}
          {activeTab === 'queue' && (
            <>
              {pendingList.length === 0 ? (
                /* Empty Clear State Card */
                <div className="p-12 text-center rounded-2xl bg-slate-50/50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2">
                  <div className="w-12 h-12 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto text-xl shadow-2xs">
                    <i className="fa-solid fa-circle-check"></i>
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    Approval Queue is Clear
                  </h4>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto">
                    No pending approvals
                  </p>
                </div>
              ) : (
                /* Pending Request Cards List */
                <div className="space-y-3">
                  {pendingList.map((req) => {
                    const reqDateStr = req.requestedAt
                      ? new Date(req.requestedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          month: 'short',
                          day: 'numeric'
                        })
                      : 'Just now';
                    const isReopened = !!req.reopened;

                    return (
                      <div
                        key={req.id}
                        className="p-4 rounded-2xl bg-white dark:bg-[#151D2A] border border-slate-200/90 dark:border-white/10 shadow-xs space-y-3.5 transition hover:border-amber-400"
                      >
                        {/* Header Row */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-white/[0.06] pb-3">
                          <div className="flex items-center gap-2.5">
                            <span className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 border border-amber-300/60 flex items-center justify-center font-bold text-xs">
                              {req.day || req.dayNum || 1}
                            </span>
                            <div>
                              <div className="flex items-center gap-2">
                                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                                  {req.candidateName || req.empName}
                                </h4>
                                <span className="px-2 py-0.2 rounded-md font-mono text-[10px] font-bold bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                                  Punc #{req.punc || req.punchId || req.empKey || '—'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                                <span>{req.department || req.dept || 'Staff'}</span>
                                <span>&bull;</span>
                                <span>{req.location || req.loc || 'HQ'}</span>
                                <span>&bull;</span>
                                <span className="font-bold text-slate-700 dark:text-slate-300">
                                  {req.dateFormatted || `Day ${req.day || req.dayNum || 1}`}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 self-start sm:self-center">
                            {isReopened && (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-300 flex items-center gap-1">
                                <i className="fa-solid fa-arrow-rotate-left text-[9px]"></i> Reopened by{' '}
                                {req.reopenedBy || 'CEO'}
                              </span>
                            )}
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-300 flex items-center gap-1 font-mono">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>{' '}
                              PENDING REVIEW
                            </span>
                          </div>
                        </div>

                        {/* Proposed Delta Visual & Reason Box */}
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                          {/* Left: Old -> New */}
                          <div className="md:col-span-4 p-2.5 rounded-xl bg-slate-50 dark:bg-black/20 border border-slate-200/70 dark:border-white/10 flex items-center justify-around">
                            <div className="text-center">
                              <span className="text-[9.5px] uppercase font-bold text-slate-400 block mb-0.5">
                                Recorded
                              </span>
                              <span className="px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold bg-white dark:bg-white/10 border border-slate-200 dark:border-white/10 text-rose-700">
                                {req.oldStatus || req.oldCode || '—'}
                              </span>
                            </div>
                            <i className="fa-solid fa-arrow-right text-slate-400 text-xs"></i>
                            <div className="text-center">
                              <span className="text-[9.5px] uppercase font-bold text-indigo-500 block mb-0.5">
                                Proposed
                              </span>
                              <span className="px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold bg-emerald-600 text-white shadow-2xs">
                                {req.newStatus || req.requestedCode || '—'}
                              </span>
                            </div>
                          </div>

                          {/* Right: Reason for Change */}
                          <div className="md:col-span-8 p-2.5 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-800/40 text-xs">
                            <div className="flex items-center justify-between text-[10px] text-amber-800 dark:text-amber-300 font-bold uppercase tracking-wider mb-1">
                              <span>Reason for Change:</span>
                              <span className="font-normal font-sans text-slate-400">
                                By {req.requestedBy || 'Staff'} &bull; {reqDateStr}
                              </span>
                            </div>
                            <p className="text-slate-800 dark:text-slate-200 font-medium leading-relaxed italic">
                              "{req.reason || 'Regularization request'}"
                            </p>
                          </div>
                        </div>

                        {/* Action Buttons Footer */}
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-[10.5px] text-slate-400 font-mono">
                            Ticket ID: #{req.id}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleReject(req)}
                              className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200/80 transition flex items-center gap-1 cursor-pointer"
                            >
                              <i className="fa-solid fa-xmark text-[11px]"></i>
                              <span>Reject</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleApprove(req)}
                              className="px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition flex items-center gap-1 cursor-pointer"
                            >
                              <i className="fa-solid fa-check text-[11px]"></i>
                              <span>Approve</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* VIEW 2: 2-MONTH ARCHIVE */}
          {activeTab === 'archive' && (
            <div className="space-y-3">
              {archiveList.length === 0 ? (
                <div className="p-12 text-center rounded-2xl bg-slate-50/50 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/10 space-y-2">
                  <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-white/10 text-slate-400 flex items-center justify-center mx-auto text-xl">
                    <i className="fa-solid fa-box-archive"></i>
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    Archive is Empty
                  </h4>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto">
                    No historical resolved change requests found.
                  </p>
                </div>
              ) : (
                archiveList.map((req) => (
                  <div
                    key={req.id}
                    className="p-3.5 rounded-2xl bg-slate-50/70 dark:bg-white/[0.02] border border-slate-200/60 dark:border-white/5 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <strong className="text-slate-900 dark:text-white">
                          {req.candidateName || req.empName}
                        </strong>
                        <span className="text-slate-400">
                          &bull; Day {req.day || req.dayNum} ({req.newStatus || req.requestedCode})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 italic mt-0.5">
                        "{req.reason}"
                      </div>
                    </div>
                    <div className="text-right flex items-center gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase ${
                          req.status === 'approved'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3 border-t border-slate-100 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.02] flex items-center justify-between text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 live-dot"></span>
            <span>
              Storage: <strong className="text-slate-600 dark:text-slate-300 font-mono">YASH_DEPT_MATRIX_REQUESTS_V1</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="px-5 py-1.5 rounded-xl bg-slate-900 hover:bg-black dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 font-bold text-xs transition cursor-pointer shadow-xs active:scale-95"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
