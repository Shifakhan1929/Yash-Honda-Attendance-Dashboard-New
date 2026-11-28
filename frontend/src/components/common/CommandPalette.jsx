// Global Search / Quick Navigation Command Palette (Ctrl/Cmd + K)
// & Muster Matrix "Find Employee" Search Card (F / Find button)

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { getDynamicNavigationItems } from '../../utils/navigationRegistry';

export default function CommandPalette() {
  const { activeModal, closeModal, openModal } = useModal();
  const { switchView, allRosterEmployees } = useOrgStore();
  const { currentUser, hasRbacPermission } = useAuth();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const itemRefs = useRef([]);
  const inputRef = useRef(null);
  const modalRef = useRef(null);
  const previousFocusRef = useRef(null);
  const skipFocusRestoreRef = useRef(false);

  const isOpen = activeModal?.id === 'cmdPalette';
  const isEmployeeFindMode = activeModal?.payload?.mode === 'employee';
  const userRole = currentUser?.role || 'Employee';
  const isEmployee = String(userRole).toLowerCase() === 'employee';

  const handleClose = useCallback((restoreFocus = true) => {
    skipFocusRestoreRef.current = !restoreFocus;
    closeModal();
  }, [closeModal]);

  // Capture previous focus, reset query/index, and restore focus on close
  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement;
      skipFocusRestoreRef.current = false;
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    } else if (!skipFocusRestoreRef.current && previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      setTimeout(() => prev.focus(), 20);
    }
  }, [isOpen]);

  // Dynamic, permission-filtered navigation items from shared registry (global mode)
  const navItems = useMemo(() => {
    if (isEmployeeFindMode) return [];
    return getDynamicNavigationItems({
      userRole,
      isEmployee,
      hasRbacPermission,
      switchView,
      openModal
    });
  }, [isEmployeeFindMode, userRole, isEmployee, hasRbacPermission, switchView, openModal]);

  const filteredNav = useMemo(() => {
    if (isEmployeeFindMode) return [];
    const q = query.trim().toLowerCase();
    if (!q) return navItems;
    return navItems.filter(item =>
      item.label.toLowerCase().includes(q) ||
      item.desc.toLowerCase().includes(q) ||
      (item.keywords || []).some(k => k.toLowerCase().includes(q))
    );
  }, [isEmployeeFindMode, navItems, query]);

  // Live employee search across name, ID/punch, department, designation, and branch/location
  const filteredEmployees = useMemo(() => {
    if (isEmployee || !Array.isArray(allRosterEmployees)) return [];
    const q = query.trim().toLowerCase();
    if (!q) {
      return isEmployeeFindMode ? allRosterEmployees.slice(0, 100) : [];
    }
    return allRosterEmployees
      .filter(emp =>
        (emp.name && emp.name.toLowerCase().includes(q)) ||
        (emp.punc && String(emp.punc).toLowerCase().includes(q)) ||
        (emp.empKey && String(emp.empKey).toLowerCase().includes(q)) ||
        (emp.desig && emp.desig.toLowerCase().includes(q)) ||
        (emp.loc && emp.loc.toLowerCase().includes(q)) ||
        (emp._deptName && emp._deptName.toLowerCase().includes(q)) ||
        (emp.dept && emp.dept.toLowerCase().includes(q))
      )
      .slice(0, isEmployeeFindMode ? 100 : 10);
  }, [query, allRosterEmployees, isEmployee, isEmployeeFindMode]);

  const combinedResults = useMemo(() => {
    const list = filteredNav.map(item => ({ kind: 'nav', item }));
    filteredEmployees.forEach(emp => list.push({ kind: 'emp', item: emp }));
    return list;
  }, [filteredNav, filteredEmployees]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, isEmployeeFindMode]);

  useEffect(() => {
    const el = itemRefs.current[activeIndex];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const executeEntry = useCallback((entry) => {
    if (!entry) return;
    if (entry.kind === 'nav') {
      entry.item.run();
      handleClose(false);
    } else if (entry.kind === 'emp') {
      handleClose(false);
      if (isEmployeeFindMode) {
        window.dispatchEvent(new CustomEvent('yash:jump-to-employee', {
          detail: {
            empKey: entry.item.empKey || entry.item.id || '',
            punc: entry.item.punc || '',
            jumpToToday: true
          }
        }));
      } else {
        openModal('staffOverrideEditModal', { employee: entry.item });
      }
    }
  }, [handleClose, isEmployeeFindMode, openModal]);

  // Keyboard navigation + Tab focus trap inside palette
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose(true);
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = modalRef.current.querySelectorAll('input, button:not([disabled])');
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (combinedResults.length > 0) {
          setActiveIndex(prev => (prev + 1) % combinedResults.length);
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (combinedResults.length > 0) {
          setActiveIndex(prev => (prev - 1 + combinedResults.length) % combinedResults.length);
        }
        return;
      }
      if (e.key === 'Enter') {
        if (combinedResults.length > 0) {
          e.preventDefault();
          executeEntry(combinedResults[activeIndex] || combinedResults[0]);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose, combinedResults, activeIndex, executeEntry]);

  if (!isOpen) return null;

  if (isEmployeeFindMode) {
    return (
      <div
        id="cmdPalette"
        role="dialog"
        aria-modal="true"
        aria-label="Find employee"
        onClick={() => handleClose(true)}
        style={{ zIndex: 99999 }}
        className="fixed inset-0 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-2 sm:p-4 overflow-hidden"
      >
        <div
          ref={modalRef}
          onClick={(e) => e.stopPropagation()}
          style={{
            width: 'min(540px, calc(100vw - 24px))',
            height: 'min(470px, 78dvh)',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '16px',
            boxShadow: '0 24px 60px -12px rgba(15, 23, 42, 0.28)'
          }}
          className="relative overflow-hidden flex flex-col animate-popover"
        >
          {/* Top Search Bar */}
          <div className="flex items-center px-4 py-3.5 gap-3 border-b border-slate-100 shrink-0 bg-white">
            <i className="fa-solid fa-magnifying-glass text-indigo-600 text-sm shrink-0"></i>
            <input
              ref={inputRef}
              id="find-employee-input"
              type="text"
              placeholder="Find employee..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full bg-transparent text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
              autoFocus
            />
            <button
              type="button"
              id="btn-cmd-palette-close-top"
              onClick={() => handleClose(true)}
              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-mono font-bold text-slate-500 transition cursor-pointer shrink-0"
              title="Close (Esc)"
              aria-label="Close Find Employee"
            >
              ESC
            </button>
          </div>

          {/* Scrollable Employee Cards */}
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2.5 space-y-2 bg-slate-50/40">
            {filteredEmployees.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-1.5">
                <div className="text-indigo-500 text-lg">
                  <i className="fa-solid fa-user-slash"></i>
                </div>
                <div className="text-xs font-bold text-slate-800">
                  No matching employees found
                </div>
                <div className="text-[11px] text-slate-500">
                  Search by employee name, ID, department, designation, or branch.
                </div>
              </div>
            ) : (
              filteredEmployees.map((emp, idx) => {
                const isSelected = activeIndex === idx;
                const initial = String(emp.name || 'E').trim().charAt(0).toUpperCase() || 'E';
                const empId = emp.punc || emp.sl || idx + 1;
                const deptLabel = emp._deptName || emp.dept || 'Staff';
                const desigLabel = emp.desig || 'Staff';
                const locLabel = emp.loc || 'HQ';

                return (
                  <button
                    key={emp.empKey || emp.punc || idx}
                    ref={(el) => { itemRefs.current[idx] = el; }}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeEntry({ kind: 'emp', item: emp })}
                    className={`w-full text-left rounded-2xl border px-3.5 py-3 flex items-center justify-between gap-3 transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#F3F5FF] border-indigo-200 shadow-2xs'
                        : 'bg-white border-slate-100 hover:bg-slate-50/90'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 font-bold text-sm flex items-center justify-center shrink-0 border border-indigo-100">
                        {initial}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[13.5px] font-bold text-slate-900 truncate">
                            {emp.name}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-mono text-[11px] font-bold shrink-0">
                            #{empId}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5 min-w-0 truncate">
                          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0"></span>
                          <span className="truncate">
                            {deptLabel} &bull; {desigLabel} &bull; {locLabel}
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-bold text-indigo-600 hover:text-indigo-700 whitespace-nowrap shrink-0">
                      Jump to Today &rarr;
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Bottom Keyboard Shortcut Footer */}
          <div className="px-4 py-2.5 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 shrink-0">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono text-[10px] text-slate-700">&uarr;</kbd>
                <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono text-[10px] text-slate-700">&darr;</kbd>
                <span>Navigate</span>
              </span>
              <span className="text-slate-300">&bull;</span>
              <span className="inline-flex items-center gap-1">
                <kbd className="px-2 py-0.5 rounded border border-slate-200 bg-white font-mono text-[10px] text-slate-700">Enter</kbd>
                <span>Select</span>
              </span>
            </div>
            {allRosterEmployees?.length > 100 && !query.trim() && (
              <span className="text-[10.5px] text-slate-400 hidden sm:inline">
                Showing first 100 of {allRosterEmployees.length}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      id="cmdPalette"
      role="dialog"
      aria-modal="true"
      onClick={() => handleClose(true)}
      style={{ zIndex: 99999 }}
      className="fixed inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 overflow-hidden"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #FECACA',
          borderTop: '3px solid #DC2626',
          boxShadow: '0 25px 60px -12px rgba(220, 38, 38, 0.24)',
          height: 'min(78vh, 620px)'
        }}
        className="relative w-full max-w-xl rounded-2xl overflow-hidden flex flex-col animate-popover"
      >
        {/* FIXED TOP SEARCH BAR */}
        <div
          style={{ backgroundColor: '#FFFFFF', borderBottom: '1px solid #FEE2E2' }}
          className="flex items-center px-4 py-3.5 gap-3 shrink-0"
        >
          <i style={{ color: '#DC2626' }} className="fa-solid fa-magnifying-glass text-sm shrink-0"></i>
          <input
            ref={inputRef}
            type="text"
            placeholder="Search or jump to..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ color: '#0F172A' }}
            className="w-full bg-transparent text-sm font-semibold placeholder:text-slate-400 focus:outline-none"
            autoFocus
          />
          <button
            type="button"
            id="btn-cmd-palette-close-top"
            onClick={() => handleClose(true)}
            style={{
              backgroundColor: '#FFF5F5',
              border: '1px solid #FECACA',
              color: '#991B1B'
            }}
            className="px-2 py-1 rounded-lg hover:bg-red-100/70 text-[10px] font-mono font-extrabold transition cursor-pointer shrink-0"
            title="Close (Esc)"
            aria-label="Close Command Palette"
          >
            ESC
          </button>
        </div>

        {/* SCROLLABLE RESULTS SECTION */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2.5 space-y-1">
          {filteredNav.length > 0 && (
            <div
              style={{ color: '#991B1B' }}
              className="px-2.5 py-1.5 text-[10px] font-extrabold uppercase tracking-wider"
            >
              QUICK ACTIONS
            </div>
          )}

          {filteredNav.map((item, idx) => {
            const isSelected = activeIndex === idx;
            return (
              <button
                key={item.id}
                ref={el => { itemRefs.current[idx] = el; }}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => executeEntry({ kind: 'nav', item })}
                style={
                  isSelected
                    ? { backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }
                    : { backgroundColor: 'transparent', border: '1px solid transparent' }
                }
                className="w-full text-left flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition text-xs group"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    style={
                      isSelected
                        ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                        : { backgroundColor: '#FFF5F5', color: '#DC2626', border: '1px solid #FECACA' }
                    }
                    className="w-8 h-8 rounded-xl flex items-center justify-center text-xs shrink-0 transition"
                  >
                    <i className={item.icon}></i>
                  </div>
                  <div className="min-w-0">
                    <strong style={{ color: isSelected ? '#991B1B' : '#0F172A' }} className="block text-[13px] font-bold truncate">
                      {item.label}
                    </strong>
                    <span style={{ color: '#64748B' }} className="text-[11px] block truncate">
                      {item.desc}
                    </span>
                  </div>
                </div>
                <i
                  style={{ color: isSelected ? '#DC2626' : '#CBD5E1' }}
                  className="fa-solid fa-arrow-right text-[11px] shrink-0 ml-2 transition"
                ></i>
              </button>
            );
          })}

          {filteredEmployees.length > 0 && (
            <>
              <div
                style={{ color: '#991B1B', borderTop: '1px solid #FEE2E2' }}
                className="px-2.5 pt-2.5 pb-1 mt-1 text-[10px] font-extrabold uppercase tracking-wider"
              >
                EMPLOYEES ({filteredEmployees.length})
              </div>
              {filteredEmployees.map((emp, eIdx) => {
                const flatIdx = filteredNav.length + eIdx;
                const isSelected = activeIndex === flatIdx;
                return (
                  <button
                    key={emp.empKey || emp.punc || eIdx}
                    ref={el => { itemRefs.current[flatIdx] = el; }}
                    type="button"
                    onMouseEnter={() => setActiveIndex(flatIdx)}
                    onClick={() => executeEntry({ kind: 'emp', item: emp })}
                    style={
                      isSelected
                        ? { backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }
                        : { backgroundColor: 'transparent', border: '1px solid transparent' }
                    }
                    className="w-full text-left flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition text-xs group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        style={
                          isSelected
                            ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                            : { backgroundColor: '#FFF5F5', color: '#DC2626', border: '1px solid #FECACA' }
                        }
                        className="w-8 h-8 rounded-xl flex items-center justify-center text-[11px] font-mono font-bold shrink-0 transition"
                      >
                        #{emp.punc || emp.sl || eIdx + 1}
                      </div>
                      <div className="min-w-0">
                        <strong style={{ color: isSelected ? '#991B1B' : '#0F172A' }} className="block text-[13px] font-bold truncate">
                          {emp.name}
                        </strong>
                        <span style={{ color: '#64748B' }} className="text-[11px] block truncate">
                          {emp.desig || 'Staff'} &bull; {emp.loc || 'HQ'} &bull; {emp._deptName || emp.dept || 'Staff'}
                        </span>
                      </div>
                    </div>
                    <span style={{ color: '#DC2626' }} className="text-[10.5px] font-bold shrink-0 ml-2">
                      Edit Profile &rarr;
                    </span>
                  </button>
                );
              })}
            </>
          )}

          {combinedResults.length === 0 && (
            <div className="py-8 px-4 text-center space-y-1.5">
              <div style={{ color: '#DC2626' }} className="text-lg">
                <i className="fa-solid fa-magnifying-glass"></i>
              </div>
              <div style={{ color: '#0F172A' }} className="text-xs font-bold">
                No matching pages or employees
              </div>
              <div style={{ color: '#64748B' }} className="text-[11px]">
                Try searching for "Day wise", "Muster", "Setup", "Rules", or an employee name.
              </div>
            </div>
          )}
        </div>

        {/* FIXED BOTTOM SHORTCUT BAR */}
        <div
          style={{
            backgroundColor: '#FFFBFB',
            borderTop: '1px solid #FEE2E2',
            color: '#64748B'
          }}
          className="px-4 py-2.5 flex items-center justify-between text-[11px] font-semibold shrink-0"
        >
          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <kbd style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA', color: '#991B1B' }} className="px-1.5 py-0.5 rounded font-mono text-[10px]">↑</kbd>
              <kbd style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA', color: '#991B1B' }} className="px-1.5 py-0.5 rounded font-mono text-[10px]">↓</kbd>
              <span>Navigate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA', color: '#991B1B' }} className="px-1.5 py-0.5 rounded font-mono text-[10px]">↵</kbd>
              <span>Open</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA', color: '#991B1B' }} className="px-1.5 py-0.5 rounded font-mono text-[10px]">ESC</kbd>
              <span>Close</span>
            </span>
          </div>
          <span style={{ color: '#991B1B' }} className="font-mono text-[10px] font-bold hidden sm:inline">
            Ctrl / ⌘ + K
          </span>
        </div>
      </div>
    </div>
  );
}
