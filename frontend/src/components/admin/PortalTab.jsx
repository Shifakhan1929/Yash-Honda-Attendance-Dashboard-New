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
import PushNotificationsControlCard from '../PushNotificationsControlCard';

export default function PortalTab() {
  const {
    allRosterEmployees,
    currentOrgKey,
    switchView,
    portalSearchQuery,
    setPortalSearchQuery,
    portalNavOrigin,
    openEmployeeFromPortal
  } = useOrgStore();
  const { currentUser } = useAuth();
  const { openModal, toast } = useModal();

  const searchQuery = portalSearchQuery || '';
  const setSearchQuery = setPortalSearchQuery;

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
      toast(`Opening Employee Portal for ${emp.name} (#${emp.punc || emp.sl || '—'})`, 'info');
      openEmployeeFromPortal(emp, searchQuery);
    } else {
      if (openModal) {
        openModal('employeeLoginModal');
      } else {
        switchView('employee-portal');
      }
    }
  };

  return (
    <div id="admin-pane-portal" style={{ backgroundColor: '#FFFBFB' }} className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-4 sm:p-6">
      <div className="max-w-4xl mx-auto w-full space-y-6">

        {/* TOP ESS PORTAL LAUNCHER CARD */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1.5px solid #FECACA',
            borderTop: '4px solid #DC2626'
          }}
          className="p-6 pr-12 rounded-2xl shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4"
        >
          <div className="flex items-center gap-4">
            <div
              style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#DC2626' }}
              className="w-12 h-12 rounded-2xl flex items-center justify-center text-xl shrink-0"
            >
              <i className="fa-solid fa-id-badge"></i>
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900">
                Employee Self-Service (ESS) Portal
              </h2>
              <p className="text-xs text-slate-500">
                Search and log in as any employee to inspect personalized 31-day biometric attendance, punch timings, overtime, and monthly attendance logs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleLaunchEmployeePortal(null)}
            style={{
              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
              color: '#FFFFFF',
              boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
            }}
            className="px-4 py-2.5 rounded-xl text-xs font-extrabold transition flex items-center gap-2 cursor-pointer hover:opacity-95 active:scale-95 shrink-0"
          >
            <i className="fa-solid fa-arrow-right-to-bracket text-white"></i>
            <span>Launch ESS Login</span>
          </button>
        </div>

        {/* QUICK ACCESS ROSTER SEARCH GRID */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1.5px solid #FECACA'
          }}
          className="p-6 rounded-2xl shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <i className="fa-solid fa-users text-red-600"></i>
              <span>Select Employee to Open View</span>
            </h3>
            <span className="text-[11px] font-mono text-slate-400">
              {employees.length} Total Staff
            </span>
          </div>

          <div className="relative">
            <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"></i>
            <input
              type="text"
              id="setup-portal-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search employee by name, Punch ID, Serial No or department..."
              style={{ paddingLeft: '2.5rem' }}
              className="w-full pl-8 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/40"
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

        <PushNotificationsControlCard
          mode="admin"
          variant="card"
          orgKey={currentOrgKey || currentUser?.orgKey || 'yashhonda'}
          currentUser={currentUser}
          employees={employees}
        />

      </div>
    </div>
  );
}
