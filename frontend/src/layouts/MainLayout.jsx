// Primary Application Frame & View Dispatcher

import React, { useEffect } from 'react';
import Header from './Header';
import MobileTopBar from './MobileTopBar';
import FullScreenLoginScreen from '../components/auth/FullScreenLoginScreen';
import ToastContainer from '../components/common/ToastContainer';

// Primary Views
import ExecutiveMusterPage from '../pages/ExecutiveMusterPage';
import MusterMatrixPage from '../pages/MusterMatrixPage';
import CeoBentoPage from '../pages/CeoBentoPage';
import AdminPanelPage from '../pages/AdminPanelPage';
import EmployeePortalPage from '../pages/EmployeePortalPage';

// Global Overlays & Modals
import BankGradePayslipModal from '../components/ess/BankGradePayslipModal';
import ShortcutsModal from '../components/common/ShortcutsModal';
import CommandPalette from '../components/common/CommandPalette';
import DrilldownModal from '../components/common/DrilldownModal';
import FacilityRosterModal from '../components/common/FacilityRosterModal';
import StaffOverrideEditModal from '../components/common/StaffOverrideEditModal';
import ChangeRequestModal from '../components/governance/ChangeRequestModal';
import ApprovalQueueModal from '../components/governance/ApprovalQueueModal';
import RegularizationModal from '../components/ess/RegularizationModal';
import MobileLoginModal from '../components/auth/MobileLoginModal';
import InteractiveTutorial from '../components/common/InteractiveTutorial';
import StaffMasterModal from '../components/common/StaffMasterModal';
import ClockPickerModal from '../components/common/ClockPickerModal';
import AddEmployeeModal from '../components/common/AddEmployeeModal';
import ExportReportModal from '../components/common/ExportReportModal';
import { EditCompanyProfileModal, FacilityModal, ExecutiveModal } from '../components/common/CompanyProfileModals';
import MandatoryPasswordChangeModal from '../components/auth/MandatoryPasswordChangeModal';

import { useOrgStore } from '../context/OrgStoreContext';
import { useModal } from '../context/ModalContext';
import { useAuth } from '../context/AuthContext';
import { usePwaInstall } from '../hooks/usePwaInstall';

export default function MainLayout() {
  const { currentSuiteView, switchView, portalNavOrigin, returnToEmployeePortal } = useOrgStore();
  const { openModal, closeModal } = useModal();
  const { currentUser } = useAuth();
  const { isOnline } = usePwaInstall();
  const isEmployee = String(currentUser?.role || '').toLowerCase() === 'employee';

  // Automatically lock Employee role to Employee Self-Service Portal view only
  useEffect(() => {
    if (isEmployee && currentSuiteView !== 'employee-portal') {
      switchView('employee-portal');
    }
  }, [isEmployee, currentSuiteView, switchView]);

  // Wire Global Keyboard Shortcuts (Ctrl+K, ?, 1, 2, 3, 4, /, Esc)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        closeModal();
        return;
      }
      if (!isEmployee && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openModal('cmdPalette');
        return;
      }
      if (!isEmployee && e.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
        e.preventDefault();
        openModal('shortcutsModal');
        return;
      }
      if (!isEmployee && !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) && !e.target.isContentEditable) {
        if ((e.key.toLowerCase() === 'f' || e.key === '/') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          openModal('cmdPalette', { mode: currentSuiteView === 'muster-matrix' ? 'employee' : 'global' });
          return;
        }
        if (e.key === '1') { switchView('executive-muster'); }
        else if (e.key === '2') { switchView('ceo-bento'); }
        else if (e.key === '3') { switchView('muster-matrix'); }
        else if (e.key === '4') { switchView('admin-panel'); }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openModal, closeModal, switchView, isEmployee, currentSuiteView]);

  return (
    <div
      style={{ height: '100dvh', maxWidth: '100vw' }}
      className="w-full flex flex-col bg-[#FCFDFE] dark:bg-[#07090E] text-slate-900 dark:text-slate-100 font-sans antialiased overflow-hidden select-none relative"
    >
      {/* Ambient Background Atmosphere Elements */}
      <div className="aurora-sphere aurora-1 pointer-events-none"></div>
      <div className="aurora-sphere aurora-2 pointer-events-none"></div>
      <div className="aurora-sphere aurora-3 pointer-events-none"></div>
      <div className="architectural-grid pointer-events-none"></div>
      <div className="app-grain pointer-events-none"></div>

      {/* 1. Full-Screen Initial Login Guard */}
      <FullScreenLoginScreen />

      {/* Offline Connectivity Guard Banner */}
      {!isOnline && (
        <div
          id="pwa-offline-banner"
          role="status"
          className="w-full px-3 py-1.5 bg-red-600 text-white text-xs font-bold flex items-center justify-center gap-2 shrink-0 z-[1000]"
        >
          <i className="fa-solid fa-wifi-slash"></i>
          <span>You are offline — Live attendance data and punch submissions require an internet connection.</span>
        </div>
      )}

      {/* 2. Responsive Application Headers (Strictly hidden for Employee ESS view) */}
      {!isEmployee && currentSuiteView !== 'employee-portal' && (
        <>
          <MobileTopBar />
          <Header />
        </>
      )}

      {/* Admin Preview Return Pill (Scenario A: Back to Employee Portal; Scenario B: Back to Admin Dashboard) */}
      {!isEmployee && currentSuiteView === 'employee-portal' && (
        <div className="fixed top-4 right-4 z-[999999]">
          {portalNavOrigin?.source === 'employee-portal' ? (
            <button
              type="button"
              id="btn-back-to-employee-portal"
              onClick={() => returnToEmployeePortal()}
              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-2xl border border-white/25 flex items-center gap-2 cursor-pointer transition active:scale-95"
            >
              <i className="fa-solid fa-arrow-left"></i>
              <span>Back to Employee Portal</span>
            </button>
          ) : (
            <button
              type="button"
              id="btn-back-to-admin-dashboard"
              onClick={() => switchView('executive-muster')}
              className="px-4 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-900 text-white text-xs font-bold backdrop-blur-md border border-white/20 shadow-2xl flex items-center gap-2 cursor-pointer transition active:scale-95"
            >
              <i className="fa-solid fa-arrow-left"></i>
              <span>Back to Admin Dashboard</span>
            </button>
          )}
        </div>
      )}

      {/* 3. Primary Suite View Container - Hardened so Employee can NEVER access any other view */}
      <div className="flex-1 flex flex-col min-h-0 w-full overflow-hidden relative">
        {isEmployee ? (
          <EmployeePortalPage />
        ) : (
          <>
            {currentSuiteView === 'executive-muster' && <ExecutiveMusterPage />}
            {currentSuiteView === 'muster-matrix' && <MusterMatrixPage />}
            {currentSuiteView === 'ceo-bento' && <CeoBentoPage />}
            {currentSuiteView === 'admin-panel' && <AdminPanelPage />}
            {currentSuiteView === 'employee-portal' && <EmployeePortalPage />}
          </>
        )}
      </div>

      {/* 4. Global Modals & Overlays - Admin & Management modals strictly withheld from employee role */}
      {!isEmployee && (
        <>
          <BankGradePayslipModal />
          <ShortcutsModal />
          <CommandPalette />
          <DrilldownModal />
          <FacilityRosterModal />
          <StaffOverrideEditModal />
          <StaffMasterModal />
          <ClockPickerModal />
          <AddEmployeeModal />
          <ExportReportModal />
          <EditCompanyProfileModal />
          <FacilityModal />
          <ExecutiveModal />
          <ChangeRequestModal />
          <ApprovalQueueModal />
          <MobileLoginModal />
          <InteractiveTutorial />
        </>
      )}
      <RegularizationModal />
      <MandatoryPasswordChangeModal />

      {/* 5. Floating Toast Notification Host */}
      <ToastContainer />
    </div>
  );
}
