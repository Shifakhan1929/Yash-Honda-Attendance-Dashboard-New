// Idle chunk prefetch: warms the lazy route and modal bundles after login so the
// first click on a screen or modal paints immediately instead of waiting for a
// network round-trip plus parse.
//
// Loads are strictly sequential and only run while the browser is idle, so the
// prefetch never competes with real user work or delays first paint.

const CHUNKS = [
  // Primary views (largest first: AdminPanel is the heaviest single chunk)
  () => import('../pages/AdminPanelPage'),
  () => import('../pages/MusterMatrixPage'),
  () => import('../pages/ExecutiveMusterPage'),
  () => import('../pages/PunchesPage'),
  () => import('../pages/CeoBentoPage'),
  () => import('../pages/EmployeePortalPage'),
  // Most-used overlays
  () => import('../components/common/StaffMasterModal'),
  () => import('../components/common/ExportReportModal'),
  () => import('../components/common/FacilityRosterModal'),
  () => import('../components/common/AddEmployeeModal'),
  () => import('../components/common/ClockPickerModal'),
  () => import('../components/common/DrilldownModal')
];

let prefetchStarted = false;

function schedule(task) {
  if (typeof window === 'undefined') return;
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(task, { timeout: 2500 });
  } else {
    window.setTimeout(task, 200);
  }
}

export function prefetchAppChunks() {
  if (prefetchStarted || typeof window === 'undefined') return;
  prefetchStarted = true;

  let index = 0;
  const loadNext = () => {
    if (index >= CHUNKS.length) return;
    const load = CHUNKS[index++];
    Promise.resolve()
      .then(load)
      .catch(() => {})
      .then(() => schedule(loadNext));
  };

  schedule(loadNext);
}
