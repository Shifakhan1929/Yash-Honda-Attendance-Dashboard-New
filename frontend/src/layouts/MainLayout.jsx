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

export default function MainLayout() {
  const { currentSuiteView, switchView } = useOrgStore();
  const { openModal, closeModal } = useModal();

  // Wire Global Keyboard Shortcuts (Ctrl+K, ?, 1, 2, 3, 4, /, Esc)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        closeModal();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openModal('cmdPalette');
        return;
      }
      if (e.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
        e.preventDefault();
        openModal('shortcutsModal');
        return;
      }
      if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
        if (e.key === '1') { switchView('executive-muster'); }
        else if (e.key === '2') { switchView('ceo-bento'); }
        else if (e.key === '3') { switchView('muster-matrix'); }
        else if (e.key === '4') { switchView('admin-panel'); }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openModal, closeModal, switchView]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#FCFDFE] dark:bg-[#07090E] text-slate-900 dark:text-slate-100 font-sans antialiased overflow-hidden select-none relative">
      {/* Ambient Background Atmosphere Elements */}
      <div className="aurora-sphere aurora-1 pointer-events-none"></div>
      <div className="aurora-sphere aurora-2 pointer-events-none"></div>
      <div className="aurora-sphere aurora-3 pointer-events-none"></div>
      <div className="architectural-grid pointer-events-none"></div>
      <div className="app-grain pointer-events-none"></div>

      {/* 1. Full-Screen Initial Login Guard */}
      <FullScreenLoginScreen />

      {/* 2. Responsive Application Headers (Omitted in Full-Screen Employee ESS PWA View) */}
      {currentSuiteView !== 'employee-portal' && (
        <>
          <MobileTopBar />
          <Header />
        </>
      )}

      {/* 3. Primary Suite View Container */}
      <div className="flex-1 flex flex-col min-h-0 w-full overflow-hidden relative">
        {currentSuiteView === 'executive-muster' && <ExecutiveMusterPage />}
        {currentSuiteView === 'muster-matrix' && <MusterMatrixPage />}
        {currentSuiteView === 'ceo-bento' && <CeoBentoPage />}
        {currentSuiteView === 'admin-panel' && <AdminPanelPage />}
        {currentSuiteView === 'employee-portal' && <EmployeePortalPage />}
      </div>

      {/* 4. Global Modals & Overlays */}
      <BankGradePayslipModal />
      <ShortcutsModal />
      <CommandPalette />
      <DrilldownModal />
      <StaffOverrideEditModal />
      <StaffMasterModal />
      <ClockPickerModal />
      <AddEmployeeModal />
      <ExportReportModal />
      <EditCompanyProfileModal />
      <FacilityModal />
      <ExecutiveModal />
      <MandatoryPasswordChangeModal />
      <ChangeRequestModal />
      <ApprovalQueueModal />
      <RegularizationModal />
      <MobileLoginModal />
      <InteractiveTutorial />

      {/* 5. Floating Toast Notification Host */}
      <ToastContainer />
    </div>
  );
}
