// Primary Application Frame & View Dispatcher (with Route-Level Code Splitting)

import React, { useEffect, Suspense, lazy } from 'react';
import Header from './Header';
import MobileTopBar from './MobileTopBar';
import FullScreenLoginScreen from '../components/auth/FullScreenLoginScreen';
import ToastContainer from '../components/common/ToastContainer';
import MandatoryPasswordChangeModal from '../components/auth/MandatoryPasswordChangeModal';

import { useOrgStore } from '../context/OrgStoreContext';
import { useModal } from '../context/ModalContext';
import { useAuth } from '../context/AuthContext';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { ensureDefaultBrowserPushNotifications } from '../utils/pwaPushClient';
import { prefetchAppChunks } from '../utils/prefetchChunks';

// Lazy-loaded Primary Views (keeps initial login bundle fast on mobile networks)
const ExecutiveMusterPage = lazy(() => import('../pages/ExecutiveMusterPage'));
const MusterMatrixPage = lazy(() => import('../pages/MusterMatrixPage'));
const CeoBentoPage = lazy(() => import('../pages/CeoBentoPage'));
const PunchesPage = lazy(() => import('../pages/PunchesPage'));
const AdminPanelPage = lazy(() => import('../pages/AdminPanelPage'));
const EmployeePortalPage = lazy(() => import('../pages/EmployeePortalPage'));

// Lazy-loaded Global Overlays & Modals
const BankGradePayslipModal = lazy(() => import('../components/ess/BankGradePayslipModal'));
const ShortcutsModal = lazy(() => import('../components/common/ShortcutsModal'));
const CommandPalette = lazy(() => import('../components/common/CommandPalette'));
const DrilldownModal = lazy(() => import('../components/common/DrilldownModal'));
const FacilityRosterModal = lazy(() => import('../components/common/FacilityRosterModal'));
const StaffOverrideEditModal = lazy(() => import('../components/common/StaffOverrideEditModal'));
const ChangeRequestModal = lazy(() => import('../components/governance/ChangeRequestModal'));
const ApprovalQueueModal = lazy(() => import('../components/governance/ApprovalQueueModal'));
const RegularizationModal = lazy(() => import('../components/ess/RegularizationModal'));
const MobileLoginModal = lazy(() => import('../components/auth/MobileLoginModal'));
const InteractiveTutorial = lazy(() => import('../components/common/InteractiveTutorial'));
const StaffMasterModal = lazy(() => import('../components/common/StaffMasterModal'));
const ClockPickerModal = lazy(() => import('../components/common/ClockPickerModal'));
const AddEmployeeModal = lazy(() => import('../components/common/AddEmployeeModal'));
const ExportReportModal = lazy(() => import('../components/common/ExportReportModal'));
const MusterEditLogModal = lazy(() => import('../components/common/MusterEditLogModal'));
const EmployeeDirectoryModal = lazy(() => import('../components/common/EmployeeDirectoryModal'));
const EditCompanyProfileModal = lazy(() =>
  import('../components/common/CompanyProfileModals').then(m => ({ default: m.EditCompanyProfileModal }))
);
const FacilityModal = lazy(() =>
  import('../components/common/CompanyProfileModals').then(m => ({ default: m.FacilityModal }))
);
const ExecutiveModal = lazy(() =>
  import('../components/common/CompanyProfileModals').then(m => ({ default: m.ExecutiveModal }))
);

function ViewLoadingFallback() {
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '10px',
        backgroundColor: '#FFFBFB',
        color: '#64748B',
        fontSize: '12px',
        fontWeight: 600
      }}
    >
      <div
        style={{
          width: '28px',
          height: '28px',
          borderRadius: '9999px',
          border: '3px solid #FEE2E2',
          borderTopColor: '#DC2626',
          animation: 'spin 0.8s linear infinite'
        }}
      />
      <span>Loading module…</span>
    </div>
  );
}

export default function MainLayout() {
  const { currentSuiteView, switchView, portalNavOrigin, portalPreviewEmp } = useOrgStore();
  const { openModal, closeModal } = useModal();
  const { currentUser, isAuth, mustChangePassword } = useAuth();
  const { isOnline } = usePwaInstall();
  const isEmployee = String(currentUser?.role || '').toLowerCase() === 'employee';

  // Warm lazy route/modal chunks while the browser is idle (after login only).
  // Also auto-enable daily web push notifications for all non-Owner / non-Super-Admin users.
  useEffect(() => {
    if (isAuth) {
      prefetchAppChunks();
      const roleLower = String(currentUser?.role || '').trim().toLowerCase();
      if (!['super_admin', 'owner', 'ceo'].includes(roleLower)) {
        ensureDefaultBrowserPushNotifications({ orgKey: currentUser?.orgKey || 'yashhonda' }).catch(() => {});
      }
    }
  }, [isAuth, currentUser?.orgKey, currentUser?.role]);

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
      if (!isAuth) return;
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
        else if (e.key === '4') { switchView('punches'); }
        else if (e.key === '5') { switchView('admin-panel'); }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openModal, closeModal, switchView, isEmployee, isAuth, currentSuiteView]);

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

      {/* Authenticated Workspace (deferred until signed in and password rotation complete) */}
      {isAuth && !mustChangePassword && (
        <>
          {/* 2. Responsive Application Headers (Strictly hidden for Employee ESS view) */}
          {!isEmployee && currentSuiteView !== 'employee-portal' && (
            <>
              <MobileTopBar />
              <Header />
            </>
          )}

          {/* Admin Preview Return Pill (only when previewing another employee from Setup) */}
          {!isEmployee && currentSuiteView === 'employee-portal' && portalPreviewEmp && portalNavOrigin?.source !== 'employee-portal' && (
            <div className="fixed bottom-4 right-4 sm:bottom-auto sm:top-4 z-[999999]">
              <button
                type="button"
                id="btn-back-to-admin-dashboard"
                onClick={() => switchView('executive-muster')}
                className="px-4 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-900 text-white text-xs font-bold backdrop-blur-md border border-white/20 shadow-2xl flex items-center gap-2 cursor-pointer transition active:scale-95"
              >
                <i className="fa-solid fa-arrow-left"></i>
                <span>Back to Admin Dashboard</span>
              </button>
            </div>
          )}

          {/* 3. Primary Suite View Container - Hardened so Employee can NEVER access any other view */}
          <div className="flex-1 flex flex-col min-h-0 w-full overflow-hidden relative">
            <Suspense fallback={<ViewLoadingFallback />}>
              {isEmployee ? (
                <EmployeePortalPage />
              ) : (
                <>
                  {currentSuiteView === 'executive-muster' && <ExecutiveMusterPage />}
                  {currentSuiteView === 'muster-matrix' && <MusterMatrixPage />}
                  {currentSuiteView === 'ceo-bento' && <CeoBentoPage />}
                  {currentSuiteView === 'punches' && <PunchesPage />}
                  {currentSuiteView === 'admin-panel' && <AdminPanelPage />}
                  {currentSuiteView === 'employee-portal' && <EmployeePortalPage />}
                </>
              )}
            </Suspense>
          </div>

          {/* 4. Global Modals & Overlays - Admin & Management modals strictly withheld from employee role */}
          <Suspense fallback={null}>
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
                <MusterEditLogModal />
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
            <EmployeeDirectoryModal />
          </Suspense>
        </>
      )}

      <MandatoryPasswordChangeModal />

      {/* 5. Floating Toast Notification Host */}
      <ToastContainer />
    </div>
  );
}
