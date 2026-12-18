import React, { useEffect, useMemo, useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { fetchMusterAuditLogs } from '../../api/apiClient';
import { MONTHS } from '../../utils/constants';
import ModalPortal from './ModalPortal';

function formatLogTimestamp(iso) {
  const dt = iso ? new Date(iso) : null;
  if (!dt || Number.isNaN(dt.getTime())) return '-';
  const ist = new Date(dt.getTime() + 330 * 60 * 1000);
  const d = String(ist.getUTCDate()).padStart(2, '0');
  const m = MONTHS[ist.getUTCMonth()]?.short || 'Mon';
  const y = ist.getUTCFullYear();
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${d} ${m} ${y}, ${hh}:${mm}`;
}

function getStatusPillClass(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c || c === '-') return 'bg-slate-100 text-slate-600';
  if (c === 'SYNC') return 'bg-indigo-100 text-indigo-700';
  if (c === 'AUTO') return 'bg-slate-100 text-slate-600';
  if (c.startsWith('LT')) return 'bg-orange-100 text-orange-700';
  if (c.startsWith('EG')) return 'bg-amber-100 text-amber-700';
  if (c === 'MP' || c === 'MISSING') return 'bg-purple-100 text-purple-700';
  if (c === 'HD' || c === 'HALF') return 'bg-amber-100 text-amber-800';
  if (c === 'A' || c === 'LOP' || c === 'REJ') return 'bg-red-100 text-red-700';
  if (c === 'WO' || c === 'SWO' || c === 'H') return 'bg-indigo-100 text-indigo-700';
  if (c === 'P' || c === 'PRESENT' || /^(PL|CL|SL|EL|L|HDL)\b/.test(c)) return 'bg-emerald-100 text-emerald-700';
  return 'bg-slate-100 text-slate-700';
}

function formatMonthLabel(monthKey) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
  if (!m) return monthKey;
  const idx = Number(m[2]) - 1;
  return `${MONTHS[idx]?.name || m[2]} ${m[1]}`;
}

export default function MusterEditLogModal() {
  const { activeModal, closeModal } = useModal();
  const { currentOrgKey, selectedMonthIdx, selectedYear } = useOrgStore();

  const isOpen = activeModal?.id === 'musterEditLogModal';

  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [editorFilter, setEditorFilter] = useState('ALL');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('all'); // all | status | timing | sync

  const loadLogs = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetchMusterAuditLogs({ orgKey: currentOrgKey || 'yashhonda', limit: 300 });
      if (res && res.ok) {
        setLogs(Array.isArray(res.logs) ? res.logs : []);
      } else {
        setErrorMsg((res && (res.error || res.message)) || 'Unable to load muster edit logs.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load muster edit logs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    loadLogs();
  }, [isOpen, currentOrgKey]);

  const monthOptions = useMemo(() => {
    const set = new Set();
    const curYr = Number(selectedYear || new Date().getFullYear());
    const curMo = Number.isInteger(Number(selectedMonthIdx)) ? Number(selectedMonthIdx) : new Date().getMonth();
    // Always include current selected month + previous 3 months for quick switching
    for (let i = 0; i < 4; i++) {
      const d = new Date(curYr, curMo - i, 1);
      set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    for (const r of logs) {
      if (r.monthKey) set.add(r.monthKey);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [logs, selectedYear, selectedMonthIdx]);

  const editorOptions = useMemo(() => {
    const set = new Set();
    for (const r of logs) {
      if (r.actor && String(r.actor).trim()) set.add(String(r.actor).trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [logs]);

  const branchOptions = useMemo(() => {
    const set = new Set();
    for (const r of logs) {
      if (r.branch && String(r.branch).trim()) set.add(String(r.branch).trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((r) => {
      if (monthFilter !== 'ALL' && r.monthKey !== monthFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (editorFilter !== 'ALL' && r.actor !== editorFilter) return false;
      if (branchFilter !== 'ALL' && r.branch !== branchFilter) return false;
      if (q) {
        const hay = `${r.empName} ${r.punc} ${r.musterDay} ${r.fromCode} ${r.toCode} ${r.detail} ${r.actor} ${r.branch}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, monthFilter, categoryFilter, editorFilter, branchFilter, searchQuery]);

  const stats = useMemo(() => {
    const total = filteredLogs.length;
    const status = filteredLogs.filter(r => r.category === 'status').length;
    const timing = filteredLogs.filter(r => r.category === 'timing').length;
    return { total, status, timing };
  }, [filteredLogs]);

  const handleReset = () => {
    setSearchQuery('');
    setMonthFilter('ALL');
    setEditorFilter('ALL');
    setBranchFilter('ALL');
    setCategoryFilter('all');
  };

  if (!isOpen) return null;

  return (
    <ModalPortal>
      <div
        id="musterEditLogModal"
        style={{ zIndex: 9999 }}
        className="fixed inset-0 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-5"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeModal();
        }}
      >
        <div className="w-full max-w-6xl bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-red-900/50 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
          {/* Option 1 Header with Stat Chips */}
          <div
            style={{ background: 'linear-gradient(90deg, #DC2626, #B91C1C)', color: '#FFFFFF' }}
            className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0"
          >
            <div>
              <div className="text-sm font-extrabold flex items-center gap-2">
                <i className="fa-solid fa-clock-rotate-left text-xs"></i>
                <span>Muster Edit Log</span>
              </div>
              <div className="text-[11px] text-red-100 font-medium">
                Single-line audit history across current and previous months
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <span
                style={{ backgroundColor: '#FFFFFF', color: '#991B1B', borderColor: '#FECACA' }}
                className="px-2.5 py-1 rounded-lg border text-[11px] font-bold"
              >
                Total: <strong style={{ color: '#DC2626' }} className="font-extrabold">{stats.total}</strong>
              </span>
              <span
                style={{ backgroundColor: '#FFFFFF', color: '#991B1B', borderColor: '#FECACA' }}
                className="px-2.5 py-1 rounded-lg border text-[11px] font-bold"
              >
                Status: <strong style={{ color: '#DC2626' }} className="font-extrabold">{stats.status}</strong>
              </span>
              <span
                style={{ backgroundColor: '#FFFFFF', color: '#991B1B', borderColor: '#FECACA' }}
                className="px-2.5 py-1 rounded-lg border text-[11px] font-bold"
              >
                Timings: <strong style={{ color: '#DC2626' }} className="font-extrabold">{stats.timing}</strong>
              </span>
              <button
                type="button"
                onClick={loadLogs}
                disabled={loading}
                className="h-7 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-white text-[11px] font-bold cursor-pointer transition"
                title="Refresh logs"
              >
                <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''}`}></i>
              </button>
              <button
                type="button"
                onClick={closeModal}
                className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 border border-white/35 text-white font-extrabold flex items-center justify-center cursor-pointer transition"
                title="Close"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Filter & Quick-Pill Bar */}
          <div className="bg-red-50/70 dark:bg-slate-800/70 border-b border-red-100 dark:border-white/10 px-4 py-2.5 space-y-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search employee, punch ID, status (A → P), or edited by..."
                className="flex-1 min-w-[200px] h-7 px-2.5 rounded-lg border border-red-200 dark:border-white/15 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-red-500"
              />
              <select
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="h-7 px-2 rounded-lg border border-red-200 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none"
              >
                <option value="ALL">All Months</option>
                {monthOptions.map((mk) => (
                  <option key={mk} value={mk}>{formatMonthLabel(mk)}</option>
                ))}
              </select>
              <select
                value={editorFilter}
                onChange={(e) => setEditorFilter(e.target.value)}
                className="h-7 px-2 rounded-lg border border-red-200 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none"
              >
                <option value="ALL">All Editors</option>
                {editorOptions.map((ed) => (
                  <option key={ed} value={ed}>{ed}</option>
                ))}
              </select>
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="h-7 px-2 rounded-lg border border-red-200 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none"
              >
                <option value="ALL">All Branches</option>
                {branchOptions.map((br) => (
                  <option key={br} value={br}>{br}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleReset}
                className="h-7 px-2.5 rounded-lg border border-red-200 bg-white hover:bg-red-100 text-red-800 text-[11px] font-bold cursor-pointer transition"
              >
                Reset
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: 'all', label: 'All Edits' },
                { key: 'status', label: 'Status Changes' },
                { key: 'timing', label: 'Punch Timing Edits' },
                { key: 'approval', label: 'Leaves & Reg' }
              ].map((pill) => {
                const active = categoryFilter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setCategoryFilter(pill.key)}
                    style={active ? { backgroundColor: '#DC2626', borderColor: '#DC2626', color: '#FFFFFF' } : undefined}
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                      active
                        ? 'bg-red-600 border-red-600 text-white'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-red-300 hover:text-red-700'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}

              <span className="ml-auto px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-red-200 dark:border-white/10 text-[10.5px] font-bold text-red-900 dark:text-red-200">
                Showing: <strong className="text-red-600">{filteredLogs.length} / {logs.length}</strong>
              </span>
            </div>
          </div>

          {/* Single-Line Compact Table */}
          <div className="flex-1 overflow-auto">
            {loading && logs.length === 0 ? (
              <div className="py-12 text-center text-xs font-semibold text-slate-500">
                Loading muster edit history...
              </div>
            ) : errorMsg ? (
              <div className="py-10 text-center text-xs font-semibold text-red-600">
                {errorMsg}
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="py-12 text-center text-xs font-semibold text-slate-500">
                No muster edits match the selected filters.
              </div>
            ) : (
              <table className="w-full border-collapse text-[11.5px]">
                <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-white/10">
                  <tr className="text-left text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-3 whitespace-nowrap">Edited Date &amp; Time</th>
                    <th className="py-2 px-3 whitespace-nowrap">Employee</th>
                    <th className="py-2 px-3 whitespace-nowrap">Muster Day</th>
                    <th className="py-2 px-3 whitespace-nowrap">Branch</th>
                    <th className="py-2 px-3 whitespace-nowrap">Change (From → To)</th>
                    <th className="py-2 px-3 whitespace-nowrap">Edit Details (Timings / Reason)</th>
                    <th className="py-2 px-3 whitespace-nowrap">Edited By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {filteredLogs.map((r, idx) => (
                    <tr
                      key={r.id || `${r.createdAt}-${idx}`}
                      className="hover:bg-red-50/40 dark:hover:bg-white/5 transition-colors"
                    >
                      <td className="py-1.5 px-3 font-mono text-[10.5px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatLogTimestamp(r.createdAt)}
                      </td>
                      <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {r.empName}
                        {r.punc ? (
                          <span className="ml-1 text-[10px] font-semibold text-slate-400">#{r.punc}</span>
                        ) : null}
                      </td>
                      <td className="py-1.5 px-3 font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {r.musterDay}
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        {r.branch ? (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                            {r.branch}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-extrabold font-mono ${getStatusPillClass(r.fromCode)}`}>
                          {r.fromCode || '-'}
                        </span>
                        <span className="mx-1 text-slate-400 font-bold">→</span>
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-extrabold font-mono ${getStatusPillClass(r.toCode)}`}>
                          {r.toCode || '-'}
                        </span>
                      </td>
                      <td
                        className="py-1.5 px-3 text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap max-w-[340px] truncate"
                        title={r.detail}
                      >
                        {r.detail}
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/40 text-red-800 dark:text-red-300 text-[10.5px] font-bold">
                          {r.actor}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
