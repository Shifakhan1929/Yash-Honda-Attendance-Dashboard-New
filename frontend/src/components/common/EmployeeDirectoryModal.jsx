import React, { useEffect, useMemo, useState } from 'react';
import ModalPortal from './ModalPortal';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { fetchEmployeeDirectory } from '../../api/apiClient';
import { friendlyLocName } from '../../utils/constants';

export default function EmployeeDirectoryModal() {
  const { activeModal, closeModal } = useModal();
  const { currentOrgKey } = useOrgStore();
  const { currentUser } = useAuth();
  const isOpen = activeModal?.id === 'employeeDirectoryModal';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [directory, setDirectory] = useState([]);
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    const orgKey = currentOrgKey || currentUser?.orgKey || 'yashhonda';
    fetchEmployeeDirectory(orgKey)
      .then((res) => {
        if (cancelled) return;
        if (res && res.ok && Array.isArray(res.directory)) {
          setDirectory(res.directory);
        } else {
          setError(res?.error || 'Could not load employee directory.');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load employee directory.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, currentOrgKey, currentUser?.orgKey]);

  const branchOptions = useMemo(() => {
    const set = new Set();
    for (const emp of directory) {
      if (emp.loc) set.add(emp.loc);
    }
    return Array.from(set).sort();
  }, [directory]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return directory.filter((emp) => {
      if (branchFilter !== 'ALL' && emp.loc !== branchFilter) return false;
      if (!q) return true;
      const locFriendly = friendlyLocName(emp.loc || '').toLowerCase();
      return (
        String(emp.name || '').toLowerCase().includes(q) ||
        String(emp.desig || '').toLowerCase().includes(q) ||
        String(emp.loc || '').toLowerCase().includes(q) ||
        locFriendly.includes(q) ||
        String(emp.phone || '').toLowerCase().includes(q)
      );
    });
  }, [directory, search, branchFilter]);

  if (!isOpen) return null;

  return (
    <ModalPortal>
      <div
        style={{ zIndex: 9999 }}
        className="fixed inset-0 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
        onClick={closeModal}
      >
        <div
          style={{ maxHeight: '88dvh' }}
          className="relative w-full max-w-2xl bg-white rounded-2xl border border-red-200 border-t-4 border-t-red-600 shadow-2xl flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-red-100 bg-red-50/50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0">
                <i className="fa-solid fa-address-book text-sm"></i>
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-slate-900 truncate">
                  Employee Directory
                </h3>
                <p className="text-[11px] text-slate-500">
                  {loading ? 'Loading...' : `${filtered.length} of ${directory.length} active staff`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={closeModal}
              className="w-8 h-8 rounded-xl bg-white border border-red-200 text-slate-500 hover:text-red-600 flex items-center justify-center cursor-pointer"
              aria-label="Close directory"
            >
              <i className="fa-solid fa-xmark text-sm"></i>
            </button>
          </div>

          {/* Search & Branch Filter */}
          <div className="p-3 border-b border-slate-100 bg-white flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, designation, branch, or phone..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-red-400 text-slate-900"
              />
            </div>
            {branchOptions.length > 1 && (
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none"
              >
                <option value="ALL">All Branches</option>
                {branchOptions.map((loc) => (
                  <option key={loc} value={loc}>
                    {friendlyLocName(loc) || loc}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-[#FFFBFB]">
            {loading ? (
              <div className="py-12 text-center text-xs text-slate-400">
                <i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>
                Loading directory...
              </div>
            ) : error ? (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 text-center">
                {error}
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                No employees match your search.
              </div>
            ) : (
              filtered.map((emp) => {
                const branchLabel = friendlyLocName(emp.loc || '') || emp.loc || '—';
                const cleanPhone = String(emp.phone || '').trim();
                return (
                  <div
                    key={emp.key || emp.empKey}
                    className="p-3 rounded-xl bg-white border border-red-100 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                        {emp.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-0.5 text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-700">
                          {emp.desig || 'Staff'}
                        </span>
                        <span>•</span>
                        <span className="text-red-700 font-semibold">
                          {branchLabel}
                        </span>
                      </div>
                    </div>

                    {cleanPhone ? (
                      <a
                        href={`tel:${cleanPhone}`}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                      >
                        <i className="fa-solid fa-phone text-[10px]"></i>
                        <span>{cleanPhone}</span>
                      </a>
                    ) : (
                      <span className="text-[10.5px] text-slate-400 shrink-0">No phone</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
