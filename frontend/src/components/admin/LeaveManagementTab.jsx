import React, { useState, useMemo, useEffect } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import ModalPortal from '../common/ModalPortal';

export default function LeaveManagementTab() {
  const { leaves, leavesLoading, reloadLeaves, reviewLeave, currentOrgKey, allRosterEmployees, openEmployeeFromPortal } = useOrgStore();
  const { currentUser } = useAuth();
  const { toast } = useModal();

  useEffect(() => {
    reloadLeaves({ orgKey: currentOrgKey });
  }, [currentOrgKey, reloadLeaves]);

  const handleOpenMonthlyReport = (lv) => {
    if (!openEmployeeFromPortal) return;
    const punch = String(lv.punch_code || lv.punch_id || '').trim();
    const key = String(lv.emp_key || '').trim();
    const matched = (allRosterEmployees || []).find(e =>
      (punch && String(e.punc) === punch) ||
      (key && (String(e.empKey) === key || String(e.id) === key)) ||
      (lv.employee_name && e.name && e.name.toLowerCase() === lv.employee_name.toLowerCase())
    );
    const targetEmp = matched || {
      empKey: key || (punch ? `punc_${punch}` : ''),
      punc: punch,
      name: lv.employee_name || lv.emp_name || 'Staff Member',
      dept: lv.department || lv.dept || '',
      loc: lv.location || ''
    };
    openEmployeeFromPortal(targetEmp, '', 'report', 'leave-management');
  };

  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'
  const [searchQuery, setSearchQuery] = useState('');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL');

  // Review Action Modal State
  const [selectedLeave, setSelectedLeave] = useState(null);
  const [reviewAction, setReviewAction] = useState('APPROVE'); // 'APPROVE' | 'REJECT'
  const [adminRemark, setAdminRemark] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);

  // Filtered Leave Requests
  const filteredLeaves = useMemo(() => {
    let list = Array.isArray(leaves) ? [...leaves] : [];

    if (statusFilter !== 'ALL') {
      list = list.filter(l => l.status === statusFilter);
    }

    if (leaveTypeFilter !== 'ALL') {
      list = list.filter(l => l.leave_type === leaveTypeFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(l => {
        const name = (l.employee_name || l.emp_name || '').toLowerCase();
        const punch = String(l.punch_code || l.punch_id || l.emp_key || '').toLowerCase();
        const dept = (l.department || l.dept || '').toLowerCase();
        return (
          name.includes(q) ||
          punch.includes(q) ||
          dept.includes(q) ||
          (l.location && l.location.toLowerCase().includes(q)) ||
          (l.reason && l.reason.toLowerCase().includes(q))
        );
      });
    }

    // Sort: Pending first, then newest created_at
    list.sort((a, b) => {
      if (a.status === 'PENDING' && b.status !== 'PENDING') return -1;
      if (a.status !== 'PENDING' && b.status === 'PENDING') return 1;
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });

    return list;
  }, [leaves, statusFilter, leaveTypeFilter, searchQuery]);

  // KPI Metrics
  const metrics = useMemo(() => {
    const list = Array.isArray(leaves) ? leaves : [];
    const pending = list.filter(l => l.status === 'PENDING').length;
    const approved = list.filter(l => l.status === 'APPROVED').length;
    const rejected = list.filter(l => l.status === 'REJECTED').length;
    return {
      total: list.length,
      pending,
      approved,
      rejected
    };
  }, [leaves]);

  const handleOpenActionModal = (leaveItem, actionType) => {
    setSelectedLeave(leaveItem);
    setReviewAction(actionType);
    setAdminRemark(leaveItem.admin_remark || '');
  };

  const handleConfirmAction = async () => {
    if (!selectedLeave) return;
    setActionSubmitting(true);
    try {
      const res = await reviewLeave({
        leaveId: selectedLeave.id,
        action: reviewAction,
        adminRemark: adminRemark.trim(),
        actionBy: currentUser?.name || currentUser?.phone || 'Admin'
      });

      if (res && res.ok) {
        toast(`Leave request #${selectedLeave.id} ${reviewAction.toLowerCase()}d successfully.`, 'success');
        setSelectedLeave(null);
        setAdminRemark('');
      } else {
        toast(res?.error || `Failed to ${reviewAction.toLowerCase()} request.`, 'error');
        setSelectedLeave(null);
        setAdminRemark('');
      }
    } catch (err) {
      toast(err.message || 'An error occurred.', 'error');
    } finally {
      setActionSubmitting(false);
    }
  };

  return (
    <div id="subtab-leave-management" className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6 pb-24 text-left">
      <div className="max-w-7xl mx-auto">
        {/* Header & Subtitle */}
        <div style={{ marginBottom: '28px' }} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pr-10">
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-xl bg-purple-100 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center text-sm shadow-xs">
                <i className="fa-solid fa-plane-departure"></i>
              </span>
              <span>Leave Management & Approvals</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
              Review, approve, or reject employee leave applications with automatic muster ledger synchronization.
            </p>
          </div>
        </div>

        {/* Filter Controls & Search Bar */}
        <div style={{ marginBottom: '20px' }} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Status Tabs */}
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200/60 dark:border-white/10 overflow-x-auto">
            {[
              { id: 'ALL', label: 'All' },
              { id: 'PENDING', label: `Pending (${metrics.pending})` },
              { id: 'APPROVED', label: `Approved (${metrics.approved})` },
              { id: 'REJECTED', label: `Rejected (${metrics.rejected})` }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${statusFilter === tab.id
                  ? 'bg-white dark:bg-slate-800 text-purple-700 dark:text-purple-300 shadow-2xs font-extrabold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search & Leave Type Filter */}
          <div className="flex items-center gap-2 flex-1 max-w-lg">
            <div className="relative flex-1">
              <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs absolute left-3 top-1/2 -translate-y-1/2"></i>
              <input
                type="text"
                placeholder="Search by employee, punch ID, branch, or reason..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.03] text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/40"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-white text-xs cursor-pointer"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              )}
            </div>

            <select
              value={leaveTypeFilter}
              onChange={(e) => setLeaveTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.03] text-slate-900 dark:text-white text-xs font-mono focus:outline-none cursor-pointer"
            >
              <option value="ALL">All Types</option>
              <option value="Casual Leave">Casual (CL)</option>
              <option value="Paid Leave">Privilege (PL)</option>
              <option value="Sick Leave">Sick (SL)</option>
              <option value="Emergency Leave">Emergency (EL)</option>
              <option value="Other">Other (L)</option>
            </select>
          </div>
        </div>

        {/* Requests Table / Cards Container */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
          {filteredLeaves.length === 0 ? (
            <div className="py-16 text-center text-slate-400 space-y-3">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 dark:bg-white/5 flex items-center justify-center text-xl text-slate-300 dark:text-slate-600">
                <i className="fa-solid fa-inbox"></i>
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300">No Leave Requests Found</h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  {statusFilter !== 'ALL' || searchQuery
                    ? 'No requests match the selected filters.'
                    : 'There are no leave requests submitted in this organization yet.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-white/[0.02] border-b border-slate-200/80 dark:border-white/10 text-slate-500 dark:text-slate-400 font-mono text-[11px] uppercase tracking-wider">
                    <th className="py-3 px-4 font-bold">Employee</th>
                    <th className="py-3 px-3 font-bold">Leave Type</th>
                    <th className="py-3 px-3 font-bold">Duration & Dates</th>
                    <th className="py-3 px-4 font-bold">Reason</th>
                    <th className="py-3 px-3 font-bold">Status</th>
                    <th className="py-3 px-4 font-bold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {filteredLeaves.map((lv) => {
                    const statusBadges = {
                      PENDING: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300/80 dark:border-amber-700/60',
                      APPROVED: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300/80 dark:border-emerald-700/60',
                      REJECTED: 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-300/80 dark:border-rose-700/60'
                    };

                    const typeLabels = {
                      'Paid Leave': { label: 'Privilege Leave', code: 'PL', color: 'bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-300' },
                      'Casual Leave': { label: 'Casual Leave', code: 'CL', color: 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-300' },
                      'Sick Leave': { label: 'Sick Leave', code: 'SL', color: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300' },
                      'Emergency Leave': { label: 'Emergency Leave', code: 'EL', color: 'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border-orange-300' },
                      'Other': { label: 'Other', code: 'L', color: 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300 border-slate-300' },
                      PAID: { label: 'Privilege Leave', code: 'PL', color: 'bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-300' },
                      CASUAL: { label: 'Casual Leave', code: 'CL', color: 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-300' },
                      SICK: { label: 'Sick Leave', code: 'SL', color: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300' },
                      EMERGENCY: { label: 'Emergency Leave', code: 'EL', color: 'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border-orange-300' },
                      OTHER: { label: 'Other', code: 'L', color: 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300 border-slate-300' }
                    };

                    const tInfo = typeLabels[lv.leave_type] || { label: lv.leave_type || 'Leave', code: 'L', color: 'bg-purple-100 text-purple-700 border-purple-300' };

                    return (
                      <tr key={lv.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition">
                        {/* Employee Details */}
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenMonthlyReport(lv)}
                              className="text-left font-bold text-slate-900 dark:text-white hover:text-red-600 hover:underline cursor-pointer transition"
                              title="Open Monthly Attendance Report"
                            >
                              {lv.employee_name || lv.emp_name || 'Staff Member'}
                            </button>
                            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-100 dark:bg-white/10 text-slate-500 font-normal">
                              #{lv.punch_code || lv.punch_id || lv.emp_key}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {lv.department || lv.dept || 'Department'} &bull; {lv.location || 'Branch'}
                          </div>
                        </td>

                        {/* Leave Type */}
                        <td className="py-3 px-3">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${tInfo.color}`}>
                            <span>{tInfo.label}</span>
                            <span className="text-[10px] font-mono opacity-80">({tInfo.code})</span>
                          </span>
                        </td>

                        {/* Duration & Dates */}
                        <td className="py-3 px-3 font-mono">
                          <div className="font-bold text-slate-800 dark:text-slate-200">
                            {lv.from_date}
                            {lv.to_date && lv.to_date !== lv.from_date && (
                              <span className="text-slate-400 font-normal"> &rarr; {lv.to_date}</span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {lv.duration_type === 'HALF_DAY'
                              ? `0.5 Day (${lv.half_day_session === 'SECOND_HALF' ? '2nd Half' : '1st Half'})`
                              : `${lv.total_days || lv.days_count || 1} Full Day(s)`}
                          </div>
                        </td>

                        {/* Reason */}
                        <td className="py-3 px-4 max-w-xs">
                          <div className="text-slate-700 dark:text-slate-300 line-clamp-2" title={lv.reason}>
                            {lv.reason}
                          </div>
                          {lv.admin_remark && (
                            <div className="text-[11px] text-slate-400 italic mt-0.5 truncate" title={`Admin Remark: ${lv.admin_remark}`}>
                              Remark: {lv.admin_remark}
                            </div>
                          )}
                        </td>

                        {/* Status */}
                        <td className="py-3 px-3">
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold border uppercase font-mono ${statusBadges[lv.status] || statusBadges.PENDING}`}>
                            {lv.status === 'APPROVED' && <i className="fa-solid fa-check text-[10px]"></i>}
                            {lv.status === 'REJECTED' && <i className="fa-solid fa-xmark text-[10px]"></i>}
                            {lv.status === 'PENDING' && <i className="fa-regular fa-clock text-[10px]"></i>}
                            <span>{lv.status}</span>
                          </span>
                        </td>

                        {/* Actions */}
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {lv.status === 'PENDING' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenActionModal(lv, 'APPROVE')}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-[11px] font-bold transition flex items-center gap-1 shadow-2xs cursor-pointer"
                                  title="Approve Leave Application"
                                >
                                  <i className="fa-solid fa-check text-[10px]"></i>
                                  <span>Approve</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleOpenActionModal(lv, 'REJECT')}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-[11px] font-bold transition flex items-center gap-1 shadow-2xs cursor-pointer"
                                  title="Reject Leave Application"
                                >
                                  <i className="fa-solid fa-xmark text-[10px]"></i>
                                  <span>Reject</span>
                                </button>
                              </>
                            ) : (
                              <span
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-400 text-[11px] font-medium"
                                title={lv.action_by ? `Reviewed by ${lv.action_by}` : 'Decision finalized'}
                              >
                                <i className="fa-solid fa-lock text-[9px] opacity-70"></i>
                                <span>{lv.action_by ? lv.action_by.split(' (')[0] : 'Reviewed'}</span>
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ================= REVIEW ACTION MODAL ================= */}
      {selectedLeave && (
        <ModalPortal>
        <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in">
          <div style={{ maxHeight: '90dvh' }} className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 rounded-3xl max-w-md w-full shadow-2xl overflow-y-auto flex flex-col animate-scale-up text-left">
            {/* Modal Header */}
            <div className={`px-6 py-4 border-b flex items-center justify-between ${reviewAction === 'APPROVE'
              ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-200/70 dark:border-emerald-800/40'
              : 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-200/70 dark:border-rose-800/40'
              }`}>
              <div className="flex items-center gap-2.5">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold shadow-xs ${reviewAction === 'APPROVE'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-rose-600 text-white'
                  }`}>
                  <i className={`fa-solid ${reviewAction === 'APPROVE' ? 'fa-check' : 'fa-xmark'}`}></i>
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    {reviewAction === 'APPROVE' ? 'Approve Leave Request' : 'Reject Leave Request'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Request ID #{selectedLeave.id}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedLeave(null)}
                className="w-7 h-7 rounded-full bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/20 text-slate-500 hover:text-slate-700 dark:text-slate-300 flex items-center justify-center transition cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4">
              {/* Summary Card */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 dark:text-white">{selectedLeave.employee_name || selectedLeave.emp_name}</span>
                  <span className="font-mono text-[11px] text-slate-400">#{selectedLeave.punch_code || selectedLeave.punch_id || selectedLeave.emp_key}</span>
                </div>
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-300 font-mono">
                  <span>Dates:</span>
                  <span className="font-bold">
                    {selectedLeave.from_date} {selectedLeave.to_date !== selectedLeave.from_date ? `→ ${selectedLeave.to_date}` : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                  <span>Duration:</span>
                  <span className="font-bold">
                    {selectedLeave.duration_type === 'HALF_DAY'
                      ? `Half Day (${selectedLeave.half_day_session === 'SECOND_HALF' ? '2nd Half' : '1st Half'})`
                      : `${selectedLeave.total_days || selectedLeave.days_count || 1} Day(s)`}
                  </span>
                </div>
                <div className="pt-1 border-t border-slate-200/60 dark:border-white/5 text-[11.5px] text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Reason: </span>
                  {selectedLeave.reason}
                </div>
              </div>

              {/* Action Switch Toggle */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 font-mono uppercase">
                  Decision
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewAction('APPROVE')}
                    className={`p-2 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${reviewAction === 'APPROVE'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300'
                      }`}
                  >
                    <i className="fa-solid fa-check text-xs"></i>
                    <span>Approve</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setReviewAction('REJECT')}
                    className={`p-2 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${reviewAction === 'REJECT'
                      ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300'
                      }`}
                  >
                    <i className="fa-solid fa-xmark text-xs"></i>
                    <span>Reject</span>
                  </button>
                </div>
              </div>

              {/* Admin Remark */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 font-mono uppercase">
                  Admin Remark (Optional)
                </label>
                <textarea
                  rows={2}
                  value={adminRemark}
                  onChange={(e) => setAdminRemark(e.target.value)}
                  placeholder={reviewAction === 'APPROVE' ? 'e.g. Approved. Reliever assigned.' : 'e.g. Declined due to high showroom footfall.'}
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                ></textarea>
              </div>

              {reviewAction === 'APPROVE' && (
                <div className="p-2.5 rounded-xl bg-purple-50 dark:bg-purple-950/30 border border-purple-200/60 dark:border-purple-800/40 text-[11px] text-purple-800 dark:text-purple-300 flex items-start gap-2">
                  <i className="fa-solid fa-circle-info text-xs mt-0.5 shrink-0"></i>
                  <span>Approving this request will automatically record the leave in the attendance ledger and muster matrix while preserving existing biometric punches.</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedLeave(null)}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/20 text-slate-700 dark:text-white text-xs font-semibold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmAction}
                  disabled={actionSubmitting}
                  className={`px-4 py-2 rounded-xl text-white text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50 ${reviewAction === 'APPROVE'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                    }`}
                >
                  {actionSubmitting && <i className="fa-solid fa-circle-notch fa-spin text-xs"></i>}
                  <span>Confirm {reviewAction === 'APPROVE' ? 'Approval' : 'Rejection'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}
