// Sub-tab 6: Employee Self-Service (ESS) Portal Settings & Roster Browser
// Exact UI & interaction replication matching dashboard-v1.html verbatim
// Includes:
// - Top ESS Portal Launcher Card with "Launch ESS Login" action
// - Quick Access Roster Search Grid with live filter by name, punch #, and serial #
// - Dynamic employee chips with punch badge, name, department, and direct portal launcher
// - Seamless integration with switchView('employee-portal') and EmployeeLoginModal

import React, { useState, useMemo } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';

export default function PortalTab() {
  const { allRosterEmployees, switchView } = useOrgStore();
  const { setCurrentUser } = useAuth();
  const { openModal, toast } = useModal();

  const [searchQuery, setSearchQuery] = useState('');

  const employees = useMemo(() => {
    return allRosterEmployees || [];
  }, [allRosterEmployees]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return employees;

    return employees.filter(e => {
      return (
        (e.name && e.name.toLowerCase().includes(q)) ||
        (e.punc && String(e.punc).toLowerCase().includes(q)) ||
        (e.sl && String(e.sl).toLowerCase().includes(q)) ||
        (e.dept && e.dept.toLowerCase().includes(q)) ||
        (e._deptName && e._deptName.toLowerCase().includes(q))
      );
    });
  }, [employees, searchQuery]);

  const handleLaunchEmployeePortal = (emp = null) => {
    if (emp) {
      const empKey = `punc_${emp.punc || emp.sl || ''}`;
      try {
        sessionStorage.setItem('yash_logged_in_emp', empKey);
      } catch (e) {}

      if (setCurrentUser) {
        setCurrentUser(prev => ({
          ...prev,
          name: emp.name,
          punch: emp.punc || emp.sl || '—',
          dept: emp._deptName || emp.dept || 'Staff',
          role: 'Employee'
        }));
      }

      toast(`Logged in as ${emp.name} (#${emp.punc || emp.sl || '—'})`, 'success');
      switchView('employee-portal');
    } else {
      if (openModal) {
        openModal('employeeLoginModal');
      } else {
        switchView('employee-portal');
      }
    }
  };

  return (
    <div id="admin-pane-portal" className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-4 sm:p-6 bg-slate-50 dark:bg-[#0B0F19]">
      <div className="max-w-4xl mx-auto w-full space-y-6">

        {/* TOP ESS PORTAL LAUNCHER CARD */}
        <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-500 flex items-center justify-center text-xl shrink-0">
              <i className="fa-solid fa-id-badge"></i>
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-white">
                Employee Self-Service (ESS) Portal
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Search and log in as any employee to inspect personalized 31-day biometric attendance, punch timings, overtime, and generate official bank-grade payslips.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleLaunchEmployeePortal(null)}
            className="px-4 py-2 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 text-xs font-bold transition hover:opacity-90 flex items-center gap-2 cursor-pointer shadow-md shrink-0"
          >
            <i className="fa-solid fa-arrow-right-to-bracket text-rose-500"></i>
            <span>Launch ESS Login</span>
          </button>
        </div>

        {/* QUICK ACCESS ROSTER SEARCH GRID */}
        <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
              <i className="fa-solid fa-users text-indigo-500"></i>
              <span>Select Employee to Open View</span>
            </h3>
            <span className="text-[11px] font-mono text-slate-400">
              {employees.length} Total Staff
            </span>
          </div>

          <div className="relative">
            <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
            <input
              type="text"
              id="setup-portal-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search employee by name, Punch ID or Serial No..."
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
          </div>

          <div id="setup-portal-chips-container" className="max-h-80 overflow-y-auto custom-scrollbar flex flex-wrap gap-2 pt-1">
            {filteredEmployees.length === 0 ? (
              <div className="text-xs text-slate-400 py-3 italic">
                {employees.length === 0
                  ? 'No active roster employees loaded.'
                  : `No employees found matching "${searchQuery}".`}
              </div>
            ) : (
              filteredEmployees.slice(0, 48).map((e, idx) => (
                <button
                  key={e.id || e.empKey || e.sl || idx}
                  type="button"
                  onClick={() => handleLaunchEmployeePortal(e)}
                  className="group flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-white/5 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-slate-200/80 dark:border-white/10 hover:border-rose-400 text-left transition cursor-pointer shadow-2xs"
                >
                  <span className="w-6 h-6 rounded-lg bg-rose-500/10 group-hover:bg-rose-600 group-hover:text-white text-rose-600 font-mono text-[10px] font-bold flex items-center justify-center transition">
                    {e.punc || e.sl || '•'}
                  </span>
                  <div className="leading-tight">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-200 group-hover:text-rose-600">
                      {e.name}
                    </div>
                    <div className="text-[9.5px] text-slate-400 font-medium">
                      {e._deptName || e.dept || 'Staff'}
                    </div>
                  </div>
                  <i className="fa-solid fa-chevron-right text-[9px] text-slate-300 group-hover:text-rose-500 ml-1"></i>
                </button>
              ))
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
