// Core Enterprise OrgStore Context (Multi-Org, Multi-Facility & Roster Engine)

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ORG_STORE_KEY,
  ORG_SEL_KEY,
  SELECTED_MONTH_KEY,
  SELECTED_YEAR_KEY,
  ACTIVE_MONTH_IDX,
  ACTIVE_DAY_IN_MONTH,
  CURRENT_YEAR,
  MONTHS,
  MASTER_OVERRIDES_KEY,
  DEALERSHIP_LOCATIONS
} from '../utils/constants';

const CANONICAL_LOC_MAP = {
  'BW': 'Bigwing',
  'RW': 'Redwing',
  'WS': 'Wadki',
  'SM': 'Phursungi',
  'SDG': 'Saswad',
  'ALL': 'Bigwing',
  'HQ': 'Bigwing',
  'Main Facility': 'Bigwing',
  'Main Branch': 'Bigwing',
  'Hadapsar HQ': 'Bigwing',
  'Pune Main': 'Bigwing',
  'Service Workshop': 'Wadki',
  'Workshop': 'Wadki',
  'Red Wing': 'Redwing',
  'Big Wing': 'Bigwing',
  'Sangvi': 'Saswad',
  'Fursungi': 'Phursungi',
  'Bigwing': 'Bigwing',
  'Phursungi': 'Phursungi',
  'Redwing': 'Redwing',
  'Wadki': 'Wadki',
  'Saswad': 'Saswad',
  'Urlikanchan': 'Urlikanchan',
  'BT Gowde': 'BT Gowde',
  'Sasangenagar': 'Sasangenagar',
  'Hairport': 'Hairport',
  'Hairpot': 'Hairport',
  'hairport': 'Hairport',
  'hairpot': 'Hairport'
};

export function normalizeLocation(rawLoc, empIdx = 0) {
  if (!rawLoc) return DEALERSHIP_LOCATIONS[empIdx % DEALERSHIP_LOCATIONS.length];
  const trimmed = String(rawLoc).trim();
  if (trimmed === 'ALL' || trimmed === 'Main Facility' || trimmed === 'HQ') {
    return DEALERSHIP_LOCATIONS[empIdx % DEALERSHIP_LOCATIONS.length];
  }
  return CANONICAL_LOC_MAP[trimmed] || trimmed;
}
import {
  fetchState,
  postState,
  createEmployee,
  updateEmployee,
  deleteEmployee,
  fetchShifts,
  createShift,
  updateShift,
  deleteShift,
  assignShift,
  saveShiftSchedule,
  deleteShiftSchedule,
  fetchLeaves,
  createLeaveRequest,
  actionLeaveRequest,
  fetchRegularizations,
  createRegularizationRequest,
  actionRegularizationRequest,
  fetchDefinedDeptsAndDesigs,
  fetchBranches,
  fetchRealtimeVersion
} from '../api/apiClient';
import { recalculateEmployeeWithRules, applyAutoAbsentAfterShift } from '../utils/attendanceCalculations';
import { useRules } from './RulesContext';
import { useAuth } from './AuthContext';
import { getEmployeeKey, getIstCurrentDate, getIstCurrentTime } from '../utils/dateHelpers';
import { useAttendanceSocket } from '../hooks/useAttendanceSocket';
import { queryClient, QUERY_KEYS } from '../lib/queryClient';

const OrgStoreContext = createContext(null);

// Single-organization product: Yash Honda is the only tenant. Hairport and the other
// names in DEALERSHIP_LOCATIONS are facility locations, not separate organizations.
// The legacy `window.DEFAULT_*_DEPARTMENTS` globals came from the deleted
// public/data/seed-roster.js bundle; departments now arrive from the API, so the
// initial store starts empty.
function getDefaultOrgStore() {
  return {
    yashhonda: { departments: [], locations: null, companyProfile: {} }
  };
}

function loadInitialOrgStore() {
  try {
    let raw = localStorage.getItem(ORG_STORE_KEY);
    if (!raw) {
      raw = localStorage.getItem('yashAttSuite.v4.orgs') || localStorage.getItem('yashAttSuite.v3.orgs');
    }
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        const def = getDefaultOrgStore();
        // Rebuild from the known keys only, so organisations written by an older build
        // (the removed hairport / investment tenants) are dropped instead of lingering.
        const clean = {};
        Object.keys(def).forEach(k => {
          clean[k] = (p[k] && Array.isArray(p[k].departments)) ? p[k] : def[k];
        });
        return clean;
      }
    }
  } catch (e) {
    console.warn('Failed to load org store from localStorage:', e);
  }
  return getDefaultOrgStore();
}

function determineInitialMonthIdx() {
  return new Date().getMonth();
}

function determineInitialYear() {
  return new Date().getFullYear() || CURRENT_YEAR;
}

export function OrgStoreProvider({ children }) {
  const { rules, loadOrgRules } = useRules();
  const authContext = useAuth();
  const isAuth = authContext ? authContext.isAuth : false;
  const currentUser = authContext ? authContext.currentUser : null;
  const setProvisionedUsers = authContext ? authContext.setProvisionedUsers : null;
  const isEmployee = String(currentUser?.role || '').toLowerCase() === 'employee';
  const mustChangePassword = authContext ? authContext.mustChangePassword : false;

  const [orgStore, setOrgStore] = useState(loadInitialOrgStore);
  const [currentOrgKey, setCurrentOrgKey] = useState(() => {
    try {
      const saved = localStorage.getItem(ORG_SEL_KEY);
      if (saved && saved === 'yashhonda') return saved;
    } catch { }
    return 'yashhonda';
  });

  const [selectedMonthIdx, setSelectedMonthIdx] = useState(determineInitialMonthIdx);
  const [selectedYear, setSelectedYear] = useState(determineInitialYear);
  const [currentActiveDay, setCurrentActiveDay] = useState(ACTIVE_DAY_IN_MONTH);
  const [istMinuteTick, setIstMinuteTick] = useState(() => Math.floor(Date.now() / 60000));

  useEffect(() => {
    const intervalId = setInterval(() => {
      setIstMinuteTick(Math.floor(Date.now() / 60000));
      const istDay = getIstCurrentDate()?.day;
      if (istDay) {
        setCurrentActiveDay(prev => (prev === istDay ? prev : istDay));
      }
    }, 60000);
    return () => clearInterval(intervalId);
  }, []);
  const [currentSuiteView, setCurrentSuiteView] = useState(() => {
    try {
      const saved = sessionStorage.getItem('yash_portal_nav_state');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.suiteView === 'employee-portal' && parsed?.previewEmp) {
          return 'employee-portal';
        }
      }
    } catch { }
    const roleUpper = String(currentUser?.role || '').trim().toUpperCase();
    if (['OWNER', 'CEO', 'SUPER_ADMIN'].includes(roleUpper)) {
      return 'executive-muster'; // Day wise
    }
    return 'employee-portal'; // Everyone except Owner & Super Admin lands on Monthly Attendance Report
  });
  const [currentAdminTab, setCurrentAdminTab] = useState('master');
  const [adminHubOpen, setAdminHubOpen] = useState(true);
  const [portalPreviewEmp, setPortalPreviewEmp] = useState(() => {
    try {
      const saved = sessionStorage.getItem('yash_portal_nav_state');
      return saved ? (JSON.parse(saved)?.previewEmp || null) : null;
    } catch { return null; }
  });
  const [portalNavOrigin, setPortalNavOrigin] = useState(() => {
    try {
      const saved = sessionStorage.getItem('yash_portal_nav_state');
      return saved ? (JSON.parse(saved)?.origin || null) : null;
    } catch { return null; }
  });
  const [portalSearchQuery, setPortalSearchQuery] = useState(() => {
    try {
      const saved = sessionStorage.getItem('yash_portal_nav_state');
      return saved ? (JSON.parse(saved)?.searchQuery || '') : '';
    } catch { return ''; }
  });
  const [shifts, setShifts] = useState([]);
  const [shiftsLoading, setShiftsLoading] = useState(false);
  const [leaves, setLeaves] = useState([]);
  const [leavesLoading, setLeavesLoading] = useState(false);
  const [regularizations, setRegularizations] = useState([]);
  const [regularizationsLoading, setRegularizationsLoading] = useState(false);
  const [cloudSyncState, setCloudSyncState] = useState({
    dbConfigured: false,
    lockPolicyDays: 14,
    lockCutoffDate: '',
    locksByOrg: {},
    hydrated: false,
    syncing: false
  });

  // Sync to window.orgStore for iframe backwards compatibility
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.orgStore = orgStore;
    }
  }, [orgStore]);

  // Persist orgStore to localStorage (deferred so JSON.stringify never blocks main-thread interactions)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(ORG_STORE_KEY, JSON.stringify(orgStore));
      } catch (e) {
        console.warn('LocalStorage save warning:', e);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [orgStore]);

  // Persist active org key
  useEffect(() => {
    try {
      localStorage.setItem(ORG_SEL_KEY, currentOrgKey);
    } catch { }
  }, [currentOrgKey]);

  // Persist selected month and year
  useEffect(() => {
    try {
      localStorage.setItem(SELECTED_MONTH_KEY, String(selectedMonthIdx));
    } catch { }
  }, [selectedMonthIdx]);

  useEffect(() => {
    try {
      localStorage.setItem(SELECTED_YEAR_KEY, String(selectedYear));
    } catch { }
  }, [selectedYear]);

  // In-memory + sessionStorage state cache for instantaneous tab switching / hydration
  const stateCacheRef = useRef({});
  // Mirrors cloudSyncState.hydrated. Kept in a ref so reloadFromCloud() does not change
  // identity when hydration flips — otherwise the boot effect below re-runs and refetches
  // every endpoint a second time.
  const hydratedRef = useRef(false);

  const applyHydratedState = useCallback((data, targetOrgKey = currentOrgKey) => {
    if (!data || !data.ok) return;
    hydratedRef.current = true;
    setCloudSyncState(prev => ({
      ...prev,
      dbConfigured: Boolean(data.dbConfigured),
      lockPolicyDays: data.lockPolicyDays || 14,
      lockCutoffDate: data.lockCutoffDate || '',
      locksByOrg: data.locksByOrg || {},
      hydrated: true
    }));

    if (data.dbConfigured && data.orgStore) {
      // PostgreSQL is the authoritative source for production employee records
      setOrgStore(prev => {
        const updated = { ...prev };
        Object.keys(data.orgStore).forEach(k => {
          if (data.orgStore[k] && Array.isArray(data.orgStore[k].departments)) {
            updated[k] = {
              ...updated[k],
              ...data.orgStore[k],
              departments: data.orgStore[k].departments
            };
          }
        });
        return updated;
      });
      const currentShifts = data.orgStore[targetOrgKey]?.shifts;
      if (Array.isArray(currentShifts) && currentShifts.length > 0) {
        setShifts(currentShifts);
      }
      if (Array.isArray(data.provisionedUsers) && setProvisionedUsers) {
        setProvisionedUsers(data.provisionedUsers);
      }
    }
  }, [currentOrgKey, setProvisionedUsers]);

  // Cloud state hydration triggered on authentication & when session is active
  const reloadFromCloud = useCallback(async (orgOverride = currentOrgKey) => {
    const activeOrg = orgOverride || 'yashhonda';
    const cacheKey = `yash_state_cache_${activeOrg}`;

    // Instantaneously hydrate from in-memory or sessionStorage cache if not yet hydrated
    if (!stateCacheRef.current[activeOrg]) {
      try {
        const cachedRaw = sessionStorage.getItem(cacheKey);
        if (cachedRaw) {
          const cachedData = JSON.parse(cachedRaw);
          if (cachedData && cachedData.ok) {
            stateCacheRef.current[activeOrg] = cachedData;
            applyHydratedState(cachedData, activeOrg);
          }
        }
      } catch { }
    } else if (!hydratedRef.current) {
      applyHydratedState(stateCacheRef.current[activeOrg], activeOrg);
    }

    try {
      // staleTime: 0 — every caller of reloadFromCloud() is an authoritative reload
      // (mutation response, WebSocket event, revision poll). Serving the 45s cache here
      // is what made new punches and new shifts require a manual page refresh.
      const data = await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.orgState(activeOrg),
        queryFn: () => fetchState(activeOrg),
        staleTime: 0
      });
      if (!data || !data.ok) return null;
      stateCacheRef.current[activeOrg] = data;
      try {
        sessionStorage.setItem(cacheKey, JSON.stringify(data));
      } catch { }
      applyHydratedState(data, activeOrg);
      return data;
    } catch (e) {
      console.warn('reloadFromCloud failed:', e);
      return null;
    }
  }, [currentOrgKey, applyHydratedState]);

  const reloadShifts = useCallback(async (orgKey = currentOrgKey) => {
    setShiftsLoading(true);
    try {
      // staleTime: 0 — an explicit reload must never answer from the 5 minute cache,
      // otherwise a freshly created or renamed shift is invisible until a page refresh.
      const res = await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.shifts(orgKey),
        queryFn: () => fetchShifts(orgKey),
        staleTime: 0
      });
      if (res && res.ok && Array.isArray(res.shifts)) {
        setShifts(res.shifts);
      }
    } catch (err) {
      console.warn('Failed to fetch shifts:', err);
    } finally {
      setShiftsLoading(false);
    }
  }, [currentOrgKey]);

  const reloadLeaves = useCallback(async (filters = {}) => {
    setLeavesLoading(true);
    const targetOrg = filters.orgKey || currentOrgKey;
    try {
      const useScopedKey = Boolean(filters.empKey || filters.status);
      const res = useScopedKey
        ? await fetchLeaves(targetOrg, filters.empKey || null, filters.status || null)
        : await queryClient.fetchQuery({
          queryKey: QUERY_KEYS.leaves(targetOrg),
          queryFn: () => fetchLeaves(targetOrg, null, null),
          staleTime: 0
        });
      if (res && res.ok && Array.isArray(res.leaves)) {
        setLeaves(res.leaves);
      }
      return res;
    } catch (err) {
      console.warn('Failed to fetch leaves:', err);
      return { ok: false, error: err.message };
    } finally {
      setLeavesLoading(false);
    }
  }, [currentOrgKey]);

  const reloadRegularizations = useCallback(async (filters = {}) => {
    setRegularizationsLoading(true);
    const targetOrg = filters.orgKey || currentOrgKey;
    try {
      const useScopedKey = Boolean(filters.empKey || filters.status);
      const res = useScopedKey
        ? await fetchRegularizations(targetOrg, filters.empKey || null, filters.status || null)
        : await queryClient.fetchQuery({
          queryKey: QUERY_KEYS.regularizations(targetOrg),
          queryFn: () => fetchRegularizations(targetOrg, null, null),
          staleTime: 0
        });
      if (res && res.ok && Array.isArray(res.regularizations)) {
        setRegularizations(res.regularizations);
      }
      return res;
    } catch (err) {
      console.warn('Failed to fetch regularizations:', err);
      return { ok: false, error: err.message };
    } finally {
      setRegularizationsLoading(false);
    }
  }, [currentOrgKey]);

  const prevAuthRef = useRef(isAuth);
  useEffect(() => {
    if (isAuth && !prevAuthRef.current) {
      const now = new Date();
      setSelectedMonthIdx(now.getMonth());
      setSelectedYear(now.getFullYear() || CURRENT_YEAR);
      setCurrentActiveDay(now.getDate() || ACTIVE_DAY_IN_MONTH);
    }
    prevAuthRef.current = isAuth;
  }, [isAuth]);

  const [definedDepartments, setDefinedDepartments] = useState([]);
  const [definedDesignations, setDefinedDesignations] = useState([]);
  const [definedBranches, setDefinedBranches] = useState(null);

  const reloadDefinedDeptsAndDesigs = useCallback(async (orgOverride = null) => {
    const targetOrg = (orgOverride || currentOrgKey || 'yashhonda').toLowerCase().trim();
    try {
      const res = await fetchDefinedDeptsAndDesigs(targetOrg);
      if (res && res.ok) {
        setDefinedDepartments((res.departments || []).map(d => (typeof d === 'string' ? d : d.name)).filter(Boolean));
        setDefinedDesignations((res.designations || []).map(d => (typeof d === 'string' ? d : d.name)).filter(Boolean));
        return res;
      }
    } catch { }
    return null;
  }, [currentOrgKey]);

  const reloadBranches = useCallback(async (orgOverride = null) => {
    const targetOrg = (orgOverride || currentOrgKey || 'yashhonda').toLowerCase().trim();
    try {
      const res = await fetchBranches(targetOrg);
      if (res && res.ok && Array.isArray(res.branches)) {
        setDefinedBranches(res.branches.map(b => (typeof b === 'string' ? b : b.name)).filter(Boolean));
        return res;
      }
    } catch { }
    return null;
  }, [currentOrgKey]);

  useEffect(() => {
    if (!isAuth || mustChangePassword) return;
    reloadFromCloud();
    reloadShifts();
    reloadLeaves();
    reloadRegularizations();
    reloadDefinedDeptsAndDesigs();
    reloadBranches();
  }, [isAuth, mustChangePassword, reloadFromCloud, reloadShifts, reloadLeaves, reloadRegularizations, reloadDefinedDeptsAndDesigs, reloadBranches]);

  // ── Real-time synchronization ────────────────────────────────────────────
  // Two independent paths so the dashboard can never sit on stale data:
  //   1. WebSocket event  → refresh starts on the next tick (the normal path).
  //   2. Revision poll    → 12s safety net when the socket is blocked or asleep.
  // Both funnel into one coalescing refresher, so a burst of 34 biometric punches
  // costs a single /api/state fetch instead of thirty-four.
  const pendingKindsRef = useRef(new Set());
  const isRefreshingRef = useRef(false);
  const manualRefreshPromiseRef = useRef(null);
  const [isRefreshingData, setIsRefreshingData] = useState(false);

  // Surfaces that keep their own local state (holiday list, device registry, user
  // groups...) cannot see the context refresh. They subscribe with useRealtimeTick()
  // and re-fetch when the kind they care about was just refreshed.
  const [realtimeSignal, setRealtimeSignal] = useState({ n: 0, kinds: [] });

  // Refresh only the surfaces an event actually touched.
  const runRefreshFor = useCallback(async (kinds) => {
    const targetOrg = currentOrgKey || 'yashhonda';
    const jobs = [];

    if (kinds.has('shift') || kinds.has('all')) {
      jobs.push(queryClient.invalidateQueries({ queryKey: QUERY_KEYS.shifts(targetOrg) }));
      jobs.push(queryClient.invalidateQueries({ queryKey: QUERY_KEYS.branches(targetOrg) }));
      jobs.push(reloadShifts(targetOrg));
    }
    if (kinds.has('leave') || kinds.has('all')) {
      jobs.push(queryClient.invalidateQueries({ queryKey: QUERY_KEYS.leaves(targetOrg) }));
      jobs.push(reloadLeaves({ orgKey: targetOrg }));
    }
    if (kinds.has('regularization') || kinds.has('all')) {
      jobs.push(queryClient.invalidateQueries({ queryKey: QUERY_KEYS.regularizations(targetOrg) }));
      jobs.push(reloadRegularizations({ orgKey: targetOrg }));
    }
    if (kinds.has('device') || kinds.has('all')) {
      jobs.push(queryClient.invalidateQueries({ queryKey: QUERY_KEYS.devices(targetOrg) }));
    }

    // Attendance, employees, branches, holidays, rules and shift assignments all live
    // inside /api/state (the roster renders the assigned shift name).
    const needsState = ['attendance', 'employee', 'branch', 'holiday', 'rules', 'shift', 'all'].some(k => kinds.has(k));
    let stateJobPromise = null;
    if (needsState) {
      jobs.push(queryClient.invalidateQueries({ queryKey: QUERY_KEYS.orgState(targetOrg) }));
      stateJobPromise = reloadFromCloud(targetOrg);
      jobs.push(stateJobPromise);
    }
    // Biometric ingest batches are listed from their own endpoint.
    if (kinds.has('attendance') || kinds.has('all')) {
      jobs.push(queryClient.invalidateQueries({ queryKey: ['datBatches', targetOrg] }));
    }
    if ((kinds.has('rules') || kinds.has('all')) && typeof loadOrgRules === 'function') {
      jobs.push(Promise.resolve(loadOrgRules(targetOrg)).catch(() => { }));
    }
    if (kinds.has('employee') || kinds.has('all')) {
      jobs.push(reloadDefinedDeptsAndDesigs(targetOrg));
    }
    if (kinds.has('branch') || kinds.has('all')) {
      jobs.push(reloadBranches(targetOrg));
    }
    if (kinds.has('shift') || kinds.has('employee') || kinds.has('branch') || kinds.has('all')) {
      jobs.push(queryClient.invalidateQueries({ queryKey: QUERY_KEYS.userGroups(targetOrg) }));
    }

    await Promise.allSettled(jobs);
    setRealtimeSignal(prev => ({ n: prev.n + 1, kinds: Array.from(kinds) }));
    if (stateJobPromise) {
      const stateData = await stateJobPromise.catch(() => null);
      return Boolean(stateData && stateData.ok);
    }
    return true;
  }, [currentOrgKey, reloadFromCloud, reloadShifts, reloadLeaves, reloadRegularizations, reloadDefinedDeptsAndDesigs, reloadBranches, loadOrgRules]);

  const refreshAllData = useCallback(() => {
    if (!isAuth || mustChangePassword) {
      return Promise.resolve({ ok: false, error: 'Not authenticated' });
    }
    if (manualRefreshPromiseRef.current) {
      return manualRefreshPromiseRef.current;
    }

    setIsRefreshingData(true);
    const job = (async () => {
      try {
        const allKinds = new Set([
          'all',
          'attendance',
          'employee',
          'branch',
          'holiday',
          'shift',
          'rules',
          'leave',
          'regularization',
          'device'
        ]);
        const stateOk = await runRefreshFor(allKinds);

        // Silently check SW in background without forcing a whole-page reload.
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
          navigator.serviceWorker.getRegistration('/sw.js')
            .then((reg) => reg?.update?.().catch(() => { }))
            .catch(() => { });
        }

        if (!stateOk) {
          return { ok: false, error: 'Unable to sync latest data from server.' };
        }
        return { ok: true };
      } catch (err) {
        console.warn('[manual-refresh] failed:', err);
        return { ok: false, error: err?.message || 'Refresh failed' };
      } finally {
        manualRefreshPromiseRef.current = null;
        setIsRefreshingData(false);
      }
    })();

    manualRefreshPromiseRef.current = job;
    return job;
  }, [isAuth, mustChangePassword, runRefreshFor]);

  const drainRealtimeQueue = useCallback(async () => {
    if (isRefreshingRef.current) return;
    isRefreshingRef.current = true;
    try {
      while (pendingKindsRef.current.size > 0) {
        const kinds = new Set(pendingKindsRef.current);
        pendingKindsRef.current.clear();
        try {
          await runRefreshFor(kinds);
        } catch (err) {
          console.warn('[realtime] refresh failed:', err);
        }
        // Let a burst of punches land before draining again.
        if (pendingKindsRef.current.size > 0) {
          await new Promise(resolve => setTimeout(resolve, 400));
        }
      }
    } finally {
      isRefreshingRef.current = false;
    }
  }, [runRefreshFor]);

  const scheduleRealtimeRefresh = useCallback((event) => {
    if (event && event.orgKey && currentOrgKey && String(event.orgKey).toLowerCase() !== currentOrgKey.toLowerCase()) {
      return;
    }
    const resource = String(event?.resource || '').toLowerCase();
    const blob = `${resource} ${String(event?.type || '')} ${String(event?.reason || '')}`.toLowerCase();
    const kinds = pendingKindsRef.current;

    if (resource === 'all' || blob.includes('session')) kinds.add('all');
    else if (blob.includes('shift')) kinds.add('shift');
    else if (blob.includes('usergroup') || blob.includes('user-group') || blob.includes('group')) kinds.add('employee');
    else if (blob.includes('employee') || blob.includes('roster')) kinds.add('employee');
    else if (blob.includes('branch')) kinds.add('branch');
    else if (blob.includes('holiday') || blob.includes('exception')) kinds.add('holiday');
    else if (blob.includes('rules')) kinds.add('rules');
    else if (blob.includes('leave')) kinds.add('leave');
    else if (blob.includes('regulariz')) kinds.add('regularization');
    else if (blob.includes('device')) kinds.add('device');
    else kinds.add('attendance');

    drainRealtimeQueue();
  }, [currentOrgKey, drainRealtimeQueue]);

  const { isConnected: socketOpen, isSubscribed: socketSubscribed } = useAttendanceSocket({
    enabled: isAuth && !mustChangePassword,
    orgKey: currentOrgKey,
    onAttendanceUpdated: scheduleRealtimeRefresh
  });
  // A socket that is open but not yet authenticated delivers no events — report both.
  const socketConnected = Boolean(socketOpen && socketSubscribed);

  // Safety-net poll: a cheap revision stamp tells us whether anything moved even when
  // the WebSocket never fired (proxy blocking upgrades, phone returning from sleep,
  // or a tab that was hidden for hours). Runs only while the tab is visible.
  const revisionPartsRef = useRef(null);
  useEffect(() => {
    if (!isAuth || mustChangePassword) return undefined;
    let disposed = false;

    const checkRevision = async () => {
      if (disposed || !hydratedRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      let res = null;
      try {
        res = await fetchRealtimeVersion(currentOrgKey);
      } catch { return; }
      if (disposed || !res || !res.ok || !res.parts) return;

      const prev = revisionPartsRef.current;
      revisionPartsRef.current = res.parts;
      if (!prev) return; // first read only seeds the baseline

      Object.keys(res.parts).forEach(key => {
        if (prev[key] !== res.parts[key]) {
          const kindMap = {
            employees: 'employee',
            shifts: 'shift',
            schedules: 'shift',
            attendance: 'attendance',
            leaves: 'leave',
            regularizations: 'regularization'
          };
          scheduleRealtimeRefresh({ resource: kindMap[key] || 'attendance', orgKey: currentOrgKey });
        }
      });
    };

    const timer = setInterval(checkRevision, 12000);
    const seedTimer = setTimeout(checkRevision, 1500);
    const onVisibility = () => { if (document.visibilityState === 'visible') checkRevision(); };
    const onOnline = () => checkRevision();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);

    return () => {
      disposed = true;
      clearInterval(timer);
      clearTimeout(seedTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [isAuth, mustChangePassword, currentOrgKey, scheduleRealtimeRefresh]);

  // Debounced cloud persistence
  const scheduleCloudSync = useCallback((storeToSync) => {
    if (!cloudSyncState.dbConfigured) return;
    const actorName = String(currentUser?.name || currentUser?.phone || 'Admin').trim();
    const timer = setTimeout(() => {
      postState({
        year: Number(selectedYear || CURRENT_YEAR),
        orgStore: storeToSync,
        actor: actorName,
        auditAction: 'UI State Change'
      });
    }, 1200);
    return () => clearTimeout(timer);
  }, [cloudSyncState.dbConfigured, selectedYear, currentUser]);

  const switchOrg = useCallback((orgKey) => {
    if (orgStore[orgKey]) {
      setCurrentOrgKey(orgKey);
      if (loadOrgRules) loadOrgRules(orgKey);
    }
  }, [orgStore, loadOrgRules]);

  const switchMonth = useCallback((monthIdx, year = null) => {
    const idx = Number(monthIdx);
    if (!isNaN(idx) && idx >= 0 && idx < 12) {
      setSelectedMonthIdx(idx);
    }
    if (year !== null && year !== undefined) {
      const y = Number(year);
      if (!isNaN(y) && y >= 2020 && y <= 2035) {
        setSelectedYear(y);
      }
    }
  }, []);

  const persistPortalNav = useCallback((next) => {
    try {
      if (!next || (!next.previewEmp && !next.origin && !next.searchQuery)) {
        sessionStorage.removeItem('yash_portal_nav_state');
      } else {
        sessionStorage.setItem('yash_portal_nav_state', JSON.stringify(next));
      }
    } catch { }
  }, []);

  const switchView = useCallback((view, subTab) => {
    if (isEmployee && view !== 'employee-portal') {
      return; // Lock employee strictly to employee-portal view
    }
    if (view !== 'employee-portal') {
      setPortalPreviewEmp(null);
      setPortalNavOrigin(null);
      persistPortalNav({ previewEmp: null, origin: null, searchQuery: portalSearchQuery });
    } else if (subTab === 'self') {
      setPortalPreviewEmp(null);
      setPortalNavOrigin(null);
      persistPortalNav({ previewEmp: null, origin: null, searchQuery: portalSearchQuery });
    }
    if (view === 'admin-panel' && subTab === 'master-attendance') {
      setCurrentSuiteView('punches');
      return;
    }
    setCurrentSuiteView(view);
    if (subTab) {
      setCurrentAdminTab(subTab);
      if (view === 'admin-panel') setAdminHubOpen(false);
    } else if (view === 'admin-panel') {
      setAdminHubOpen(true);
    }
  }, [isEmployee, portalSearchQuery, persistPortalNav]);

  const navigateFromPushUrl = useCallback((rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      const viewParam = String(parsed.searchParams.get('view') || '').trim().toLowerCase();
      const tabParam = String(parsed.searchParams.get('tab') || '').trim().toLowerCase();
      if (!viewParam) return;

      if (viewParam === 'home' || viewParam === 'executive-muster') {
        switchView('executive-muster');
      } else if (viewParam === 'emp' || viewParam === 'employee-portal') {
        switchView('employee-portal');
      } else if (viewParam === 'attendance' || viewParam === 'muster-matrix') {
        switchView('muster-matrix');
      } else if (viewParam === 'ceo' || viewParam === 'ceo-bento') {
        switchView('ceo-bento');
      } else if (viewParam === 'punches' || viewParam === 'master-attendance') {
        switchView('punches');
      } else if (viewParam === 'rules') {
        switchView('admin-panel', 'rules');
      } else if (viewParam === 'admin' || viewParam === 'admin-panel') {
        switchView('admin-panel', tabParam || undefined);
      }
    } catch { }
  }, [switchView]);

  useEffect(() => {
    if (typeof window === 'undefined' || !isAuth || mustChangePassword) return;
    if (window.location.search && window.location.search.includes('view=')) {
      navigateFromPushUrl(window.location.pathname + window.location.search);
      try {
        window.history.replaceState({}, '', window.location.pathname);
      } catch { }
    }
  }, [isAuth, mustChangePassword, navigateFromPushUrl]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
    const onSwMessage = (event) => {
      const msg = event && event.data;
      if (msg && msg.type === 'PUSH_NAVIGATE' && msg.url) {
        navigateFromPushUrl(msg.url);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [navigateFromPushUrl]);

  const openEmployeeFromPortal = useCallback((emp, searchQ = '', initialScreen = 'today', source = 'employee-portal') => {
    if (isEmployee || !emp) return;
    const preview = {
      empKey: emp.empKey || (emp.punc ? `punc_${emp.punc}` : emp.id),
      punch: String(emp.punc || emp.sl || '').trim(),
      name: emp.name || '',
      dept: emp._deptName || emp.dept || '',
      loc: emp.loc || '',
      desig: emp.desig || ''
    };
    const origin = { source, selectedEmpKey: preview.empKey, initialScreen };
    setPortalPreviewEmp(preview);
    setPortalNavOrigin(origin);
    setPortalSearchQuery(searchQ);
    setCurrentSuiteView('employee-portal');
    persistPortalNav({
      suiteView: 'employee-portal',
      previewEmp: preview,
      origin,
      searchQuery: searchQ
    });
  }, [isEmployee, persistPortalNav]);

  const returnToEmployeePortal = useCallback(() => {
    if (isEmployee) return;
    if (portalNavOrigin?.source === 'muster-matrix') {
      setPortalPreviewEmp(null);
      setPortalNavOrigin(null);
      setCurrentSuiteView('muster-matrix');
      persistPortalNav({
        suiteView: 'muster-matrix',
        previewEmp: null,
        origin: null,
        searchQuery: portalSearchQuery
      });
      return;
    }
    const returnTab = portalNavOrigin?.source === 'leave-management' ? 'leaves' : 'portal';
    setPortalPreviewEmp(null);
    setPortalNavOrigin(null);
    setCurrentSuiteView('admin-panel');
    setCurrentAdminTab(returnTab);
    setAdminHubOpen(false);
    persistPortalNav({
      suiteView: 'admin-panel',
      previewEmp: null,
      origin: null,
      searchQuery: portalSearchQuery
    });
  }, [isEmployee, portalNavOrigin?.source, portalSearchQuery, persistPortalNav]);

  // Enforce Employee portal lock and set role-based landing view on login
  const lastAuthIdentityRef = useRef('');
  useEffect(() => {
    const uid = currentUser?.userKey || currentUser?.empKey || currentUser?.phone || '';
    const roleUpper = String(currentUser?.role || '').trim().toUpperCase();
    const identity = uid ? `${uid}:${roleUpper}` : '';
    if (!identity) {
      lastAuthIdentityRef.current = '';
      return;
    }
    if (lastAuthIdentityRef.current !== identity) {
      lastAuthIdentityRef.current = identity;
      const hasUrlView = (() => {
        try { return Boolean(new URLSearchParams(window.location.search).get('view')); } catch { return false; }
      })();
      if (!hasUrlView) {
        const isOwnerOrSuper = ['OWNER', 'CEO', 'SUPER_ADMIN'].includes(roleUpper);
        setCurrentSuiteView(isOwnerOrSuper ? 'executive-muster' : 'employee-portal');
      }
    }
  }, [currentUser]);

  useEffect(() => {
    if (isEmployee && currentSuiteView !== 'employee-portal') {
      setCurrentSuiteView('employee-portal');
    }
  }, [isEmployee, currentSuiteView]);

  const switchAdminTab = useCallback((tab) => {
    setCurrentAdminTab(tab);
  }, []);

  // Active departments for current org with rules recalculated
  const activeDepartments = useMemo(() => {
    const org = orgStore[currentOrgKey] || { departments: [] };
    const rawDepts = org.departments || [];
    const yr = Number(selectedYear || CURRENT_YEAR);
    const isLeap = (yr % 4 === 0 && (yr % 100 !== 0 || yr % 400 === 0));
    const daysInMonth = (selectedMonthIdx === 1)
      ? (isLeap ? 29 : 28)
      : ((MONTHS[selectedMonthIdx] && MONTHS[selectedMonthIdx].days) || 31);
    const mStr = String(selectedMonthIdx);
    const ymKey = `${yr}-${mStr}`;
    const isTargetYear = (yr === Number(CURRENT_YEAR));
    const effectiveShifts = (shifts && shifts.length > 0 ? shifts : (org.shifts || []));
    const orgHolidaysList = Array.isArray(org.holidays) ? org.holidays : [];
    const orgExceptionsList = Array.isArray(org.exceptions) ? org.exceptions : [];
    const istToday = getIstCurrentDate();
    const istTime = getIstCurrentTime();

    // Deep clone and sync year+month-scoped days (supports 2026 & 2027+ seamlessly)
    return rawDepts.map(dept => {
      const clonedDept = { ...dept, employees: [] };
      clonedDept.employees = (dept.employees || []).map((rawEmp, empIdx) => {
        const normalizedLoc = normalizeLocation(rawEmp.loc, empIdx);
        const emp = { ...rawEmp, loc: normalizedLoc, _monthIdx: selectedMonthIdx, _year: yr };
        const hasYearScoped = Boolean(emp.monthlyDaysByYear && Object.prototype.hasOwnProperty.call(emp.monthlyDaysByYear, ymKey));
        const hasLegacyMonth = Boolean(emp.monthlyDays && (emp.monthlyDays[mStr] !== undefined || emp.monthlyDays[selectedMonthIdx] !== undefined));

        if (hasYearScoped) {
          emp.days = { ...(emp.monthlyDaysByYear[ymKey] || {}) };
          emp.dayDetails = { ...((emp.monthlyDayDetailsByYear && emp.monthlyDayDetailsByYear[ymKey]) || {}) };
          emp._rawDays = JSON.parse(JSON.stringify(emp.days));
          const s = emp.monthlyStatsByYear && emp.monthlyStatsByYear[ymKey];
          if (s) {
            emp.late = s.late || 0;
            emp.early = s.early || 0;
            emp.ab = s.ab || 0;
            emp.missing = s.missing || 0;
            emp.ot = s.ot || 0;
            emp.lateMin = s.lateMin || 0;
            emp.tot = s.tot || 0;
          }
        } else if (hasLegacyMonth && (isTargetYear || !emp.monthlyDaysByYear)) {
          emp.days = { ...(emp.monthlyDays[mStr] || emp.monthlyDays[selectedMonthIdx] || {}) };
          emp.dayDetails = { ...(emp.monthlyDayDetails && (emp.monthlyDayDetails[mStr] || emp.monthlyDayDetails[selectedMonthIdx]) || {}) };
          emp._rawDays = JSON.parse(JSON.stringify(emp.days));
          const s = emp.monthlyStats && (emp.monthlyStats[mStr] || emp.monthlyStats[selectedMonthIdx]);
          if (s) {
            emp.late = s.late || 0;
            emp.early = s.early || 0;
            emp.ab = s.ab || 0;
            emp.missing = s.missing || 0;
            emp.ot = s.ot || 0;
            emp.lateMin = s.lateMin || 0;
            emp.tot = s.tot || 0;
          }
        } else {
          emp.days = {};
          emp.dayDetails = {};
          emp._rawDays = {};
          emp.late = 0;
          emp.early = 0;
          emp.ab = 0;
          emp.missing = 0;
          emp.ot = 0;
          emp.lateMin = 0;
          emp.tot = 0;
        }
        const recalculated = recalculateEmployeeWithRules(
          emp,
          rules,
          selectedMonthIdx,
          daysInMonth,
          effectiveShifts,
          org.shiftSchedules || []
        );
        return applyAutoAbsentAfterShift(recalculated, {
          yr,
          monthIdx: selectedMonthIdx,
          daysInMonth,
          orgShifts: effectiveShifts,
          holidays: orgHolidaysList,
          exceptions: orgExceptionsList,
          istToday,
          istTime
        });
      });
      return clonedDept;
    });
  }, [orgStore, currentOrgKey, selectedMonthIdx, selectedYear, rules, shifts, istMinuteTick]);

  // Flat list of all employees in current org
  const allRosterEmployees = useMemo(() => {
    const list = [];
    activeDepartments.forEach(d => {
      (d.employees || []).forEach(e => {
        list.push({ ...e, _deptName: d.name, deptName: d.name, dept_name: d.name, _deptId: d.id, _deptBadge: d.badgeColor });
      });
    });
    return list;
  }, [activeDepartments]);

  const orgBranches = useMemo(() => {
    if (Array.isArray(definedBranches)) {
      return definedBranches;
    }
    const locs = orgStore?.[currentOrgKey]?.locations;
    if (Array.isArray(locs)) {
      return locs;
    }
    return [];
  }, [definedBranches, orgStore, currentOrgKey]);

  const orgHolidays = useMemo(() => {
    const h = orgStore?.[currentOrgKey]?.holidays;
    return Array.isArray(h) ? h : [];
  }, [orgStore, currentOrgKey]);

  const orgExceptions = useMemo(() => {
    const ex = orgStore?.[currentOrgKey]?.exceptions;
    return Array.isArray(ex) ? ex : [];
  }, [orgStore, currentOrgKey]);

  // Update a single employee day punch
  const updateCellPunch = useCallback((empKey, dayNum, newCode) => {
    setOrgStore(prev => {
      const copy = JSON.parse(JSON.stringify(prev));
      const org = copy[currentOrgKey];
      if (!org || !org.departments) return prev;
      const mStr = String(selectedMonthIdx);
      const targetKey = String(empKey || '').trim();

      let found = false;
      org.departments.forEach(dept => {
        (dept.employees || []).forEach(emp => {
          const k = getEmployeeKey(emp);
          if (
            k === targetKey ||
            String(emp.punc || '') === targetKey ||
            String(emp.emp_key || '') === targetKey ||
            String(emp.empKey || '') === targetKey ||
            String(emp.id || '') === targetKey
          ) {
            const dStr = String(dayNum);
            if (!emp.days) emp.days = {};
            emp.days[dStr] = newCode;
            if (emp._rawDays && typeof emp._rawDays === 'object') {
              emp._rawDays[dStr] = newCode;
            }
            if (!emp.monthlyDays) emp.monthlyDays = {};
            if (!emp.monthlyDays[mStr]) emp.monthlyDays[mStr] = {};
            emp.monthlyDays[mStr][dStr] = newCode;
            if (emp.monthlyDays[selectedMonthIdx] && typeof emp.monthlyDays[selectedMonthIdx] === 'object') {
              emp.monthlyDays[selectedMonthIdx][dStr] = newCode;
            }
            const ymKey = `${Number(selectedYear || CURRENT_YEAR)}-${mStr}`;
            if (!emp.monthlyDaysByYear) emp.monthlyDaysByYear = {};
            if (!emp.monthlyDaysByYear[ymKey]) emp.monthlyDaysByYear[ymKey] = {};
            emp.monthlyDaysByYear[ymKey][dStr] = newCode;

            const upperCode = String(newCode || '').trim().toUpperCase();
            const isCleared = !upperCode;
            const ltMatch = upperCode.match(/^LT[-:\s]?(\d+)$/);
            const egMatch = upperCode.match(/^EG[-:\s]?(\d+)$/);
            const nextLateMin = ltMatch ? parseInt(ltMatch[1], 10) : (upperCode === 'LT' ? 15 : 0);
            const nextEarlyMin = egMatch ? parseInt(egMatch[1], 10) : (upperCode === 'EG' ? 15 : 0);

            if (!emp.dayDetails) emp.dayDetails = {};
            const { cleared: _prevCleared, ...restExistingDetail } =
              (emp.dayDetails[dStr] && typeof emp.dayDetails[dStr] === 'object') ? emp.dayDetails[dStr] : {};
            const updatedDetail = isCleared
              ? {
                ...restExistingDetail,
                status: '',
                is_manual: false,
                cleared: true,
                lateMin: 0,
                earlyMin: 0,
                rawLateMin: 0,
                rawEarlyMin: 0,
                isLateWaived: false,
                isEarlyWaived: false
              }
              : {
                ...restExistingDetail,
                status: newCode,
                is_manual: true,
                lateMin: nextLateMin,
                earlyMin: nextEarlyMin,
                rawLateMin: nextLateMin,
                rawEarlyMin: nextEarlyMin,
                isLateWaived: false,
                isEarlyWaived: false
              };
            emp.dayDetails[dStr] = updatedDetail;
            if (!emp.monthlyDayDetails) emp.monthlyDayDetails = {};
            if (!emp.monthlyDayDetails[mStr]) emp.monthlyDayDetails[mStr] = {};
            emp.monthlyDayDetails[mStr][dStr] = { ...updatedDetail };
            if (emp.monthlyDayDetails[selectedMonthIdx] && typeof emp.monthlyDayDetails[selectedMonthIdx] === 'object') {
              emp.monthlyDayDetails[selectedMonthIdx][dStr] = { ...updatedDetail };
            }
            if (!emp.monthlyDayDetailsByYear) emp.monthlyDayDetailsByYear = {};
            if (!emp.monthlyDayDetailsByYear[ymKey]) emp.monthlyDayDetailsByYear[ymKey] = {};
            emp.monthlyDayDetailsByYear[ymKey][dStr] = { ...updatedDetail };
            found = true;
          }
        });
      });

      if (found) {
        scheduleCloudSync(copy);
        return copy;
      }
      return prev;
    });
  }, [currentOrgKey, selectedMonthIdx, selectedYear, scheduleCloudSync]);

  // Update a single employee day comment/note without changing attendance status
  const updateCellNote = useCallback((empKey, dayNum, noteText, authorName = '') => {
    const cleanNote = String(noteText || '').trim();
    const cleanAuthor = String(authorName || '').trim();
    const nowIso = new Date().toISOString();

    setOrgStore(prev => {
      const copy = JSON.parse(JSON.stringify(prev));
      const org = copy[currentOrgKey];
      if (!org || !org.departments) return prev;
      const mStr = String(selectedMonthIdx);
      const targetKey = String(empKey || '').trim();

      let found = false;
      org.departments.forEach(dept => {
        (dept.employees || []).forEach(emp => {
          const k = getEmployeeKey(emp);
          if (
            k === targetKey ||
            String(emp.punc || '') === targetKey ||
            String(emp.emp_key || '') === targetKey ||
            String(emp.empKey || '') === targetKey ||
            String(emp.id || '') === targetKey
          ) {
            const dStr = String(dayNum);
            if (!emp.dayDetails) emp.dayDetails = {};
            const existing = (emp.dayDetails[dStr] && typeof emp.dayDetails[dStr] === 'object')
              ? { ...emp.dayDetails[dStr] }
              : {};
            if (cleanNote) {
              existing.note = cleanNote;
              existing.noteBy = cleanAuthor || existing.noteBy || 'Admin';
              existing.noteAt = nowIso;
            } else {
              delete existing.note;
              delete existing.noteBy;
              delete existing.noteAt;
            }
            emp.dayDetails[dStr] = existing;
            if (!emp.monthlyDayDetails) emp.monthlyDayDetails = {};
            if (!emp.monthlyDayDetails[mStr]) emp.monthlyDayDetails[mStr] = {};
            emp.monthlyDayDetails[mStr][dStr] = { ...existing };
            if (emp.monthlyDayDetails[selectedMonthIdx] && typeof emp.monthlyDayDetails[selectedMonthIdx] === 'object') {
              emp.monthlyDayDetails[selectedMonthIdx][dStr] = { ...existing };
            }
            const ymKey = `${Number(selectedYear || CURRENT_YEAR)}-${mStr}`;
            if (!emp.monthlyDayDetailsByYear) emp.monthlyDayDetailsByYear = {};
            if (!emp.monthlyDayDetailsByYear[ymKey]) emp.monthlyDayDetailsByYear[ymKey] = {};
            emp.monthlyDayDetailsByYear[ymKey][dStr] = { ...existing };
            found = true;
          }
        });
      });

      if (found) {
        scheduleCloudSync(copy);
        return copy;
      }
      return prev;
    });
  }, [currentOrgKey, selectedMonthIdx, scheduleCloudSync]);

  // Update employee master metadata directly to PostgreSQL
  const updateEmployeeMaster = useCallback(async (empKey, updatedFields) => {
    const orgKey = currentOrgKey || 'yashhonda';

    // Direct PostgreSQL persistence via API first (prevents stale UI state on API failure)
    try {
      const res = await updateEmployee({
        orgKey,
        empKey,
        ...updatedFields
      });
      if (res && res.ok) {
        setOrgStore(prev => {
          const copy = JSON.parse(JSON.stringify(prev));
          const org = copy[orgKey];
          if (!org || !org.departments) return prev;

          const newDeptName = String(updatedFields.deptName || updatedFields.dept || '').trim();
          let movedEmp = null;

          org.departments.forEach(dept => {
            const list = dept.employees || [];
            for (let i = list.length - 1; i >= 0; i--) {
              const emp = list[i];
              const k = getEmployeeKey(emp);
              if (k === empKey || String(emp.punc) === String(empKey)) {
                Object.assign(emp, updatedFields);
                if (updatedFields.extraMeta) {
                  emp.extra_meta = updatedFields.extraMeta;
                }
                if (res.employee?.role) {
                  emp.role = res.employee.role;
                  emp.role_key = res.employee.role;
                }
                if (newDeptName && String(dept.name || '').trim().toLowerCase() !== newDeptName.toLowerCase()) {
                  emp.dept = newDeptName;
                  emp.dept_name = newDeptName;
                  emp._deptName = newDeptName;
                  movedEmp = emp;
                  list.splice(i, 1);
                }
              }
            }
          });

          if (movedEmp && newDeptName) {
            let targetDept = org.departments.find(d => String(d.name || '').trim().toLowerCase() === newDeptName.toLowerCase());
            if (!targetDept) {
              targetDept = {
                id: 'dept-' + newDeptName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
                name: newDeptName,
                badgeColor: 'bg-indigo-600',
                isExpanded: true,
                employees: []
              };
              org.departments.push(targetDept);
            }
            targetDept.employees.push(movedEmp);
          }

          return copy;
        });
        if (setProvisionedUsers && (res.employee?.role || updatedFields.role)) {
          const nextRole = res.employee?.role || updatedFields.role;
          setProvisionedUsers(prev => {
            const list = Array.isArray(prev) ? [...prev] : [];
            const phoneDigits = String(updatedFields.phone || '').replace(/\D/g, '').slice(-10);
            const idx = list.findIndex(u =>
              (empKey && (u.empKey === empKey || u.emp_key === empKey)) ||
              (phoneDigits && String(u.phone || '').replace(/\D/g, '').slice(-10) === phoneDigits)
            );
            if (idx >= 0) {
              list[idx] = {
                ...list[idx],
                role: nextRole,
                roleKey: nextRole,
                name: updatedFields.name || list[idx].name,
                dept: updatedFields.deptName || list[idx].dept
              };
            } else {
              list.push({
                userKey: empKey ? `emp:${empKey}` : `phone:${phoneDigits}`,
                empKey: empKey || '',
                orgKey,
                name: updatedFields.name || 'Staff',
                phone: updatedFields.phone || '',
                punch: updatedFields.punch || updatedFields.punc || '',
                role: nextRole,
                roleKey: nextRole,
                location: updatedFields.loc || 'HQ',
                dept: updatedFields.deptName || '',
                desig: updatedFields.desig || 'Staff'
              });
            }
            return list;
          });
        }
        try {
          sessionStorage.removeItem(`yash_state_cache_${orgKey}`);
          if (stateCacheRef.current) delete stateCacheRef.current[orgKey];
        } catch { }
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.userGroups(orgKey) }).catch(() => { });
        await reloadFromCloud();
      }
      return res || { ok: false, error: 'Unable to update employee details.' };
    } catch (err) {
      console.warn('Direct PostgreSQL employee update warning:', err);
      return { ok: false, error: err?.message || 'Unable to update employee details.' };
    }
  }, [currentOrgKey, reloadFromCloud]);

  // Delete employee directly from PostgreSQL
  const deleteEmployeeMaster = useCallback(async (empKey) => {
    const orgKey = currentOrgKey || 'yashhonda';
    const targetKey = String(empKey || '').trim();
    try {
      const res = await deleteEmployee(targetKey, orgKey);
      if (res && res.ok) {
        setOrgStore(prev => {
          const copy = JSON.parse(JSON.stringify(prev));
          const org = copy[orgKey];
          if (!org || !org.departments) return prev;

          org.departments.forEach(dept => {
            dept.employees = (dept.employees || []).filter(emp => {
              const k = getEmployeeKey(emp);
              const pk = emp.punc ? `punc_${emp.punc}` : '';
              return (
                k !== targetKey &&
                pk !== targetKey &&
                String(emp.punc || '') !== targetKey &&
                String(emp.emp_key || '') !== targetKey &&
                String(emp.empKey || '') !== targetKey &&
                String(emp.id || '') !== targetKey
              );
            });
            dept.count = `${dept.employees.length} Members`;
          });
          return copy;
        });
        if (setProvisionedUsers) {
          setProvisionedUsers(prev => (prev || []).filter(u => {
            const pk = u.punch ? `punc_${u.punch}` : '';
            return (
              String(u.empKey || '') !== targetKey &&
              String(u.emp_key || '') !== targetKey &&
              String(u.userKey || '') !== targetKey &&
              String(u.id || '') !== targetKey &&
              pk !== targetKey &&
              String(u.punch || '') !== targetKey
            );
          }));
        }
        try {
          sessionStorage.removeItem(`yash_state_cache_${orgKey}`);
          if (stateCacheRef.current) delete stateCacheRef.current[orgKey];
        } catch { }
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.userGroups(orgKey) }).catch(() => { });
        reloadFromCloud().catch(() => { });
      }
      return res;
    } catch (err) {
      console.error('Delete employee failed:', err);
      return { ok: false, error: err.message };
    }
  }, [currentOrgKey, reloadFromCloud]);

  // Toggle department expanded/collapsed
  const toggleDepartment = useCallback((deptId) => {
    setOrgStore(prev => {
      const copy = { ...prev };
      const org = copy[currentOrgKey];
      if (!org) return prev;
      org.departments = (org.departments || []).map(d => {
        if (d.id === deptId) {
          return { ...d, isExpanded: !d.isExpanded };
        }
        return d;
      });
      return copy;
    });
  }, [currentOrgKey]);

  // Add new employee and persist to PostgreSQL
  const addEmployee = useCallback(async (newEmp, newUser) => {
    const orgKey = currentOrgKey || 'yashhonda';

    let createdUserRecord = null;
    // 1. Persist directly to PostgreSQL database via API
    try {
      const apiRes = await createEmployee({
        orgKey,
        name: newEmp.name,
        phone: newEmp.phone || newUser?.phone,
        punch: newEmp.punc,
        role: newUser?.role || 'Employee',
        loc: newEmp.loc || newUser?.location || 'Bigwing',
        deptName: newEmp.deptName || newEmp.dept || newUser?.dept || 'WORKSHOP',
        desig: newEmp.desig || newUser?.desig || 'Staff',
        shift: newEmp.shift || '09:30 - 18:30',
        isDynamicShift: Boolean(newEmp.isDynamicShift),
        assignedShiftId: newEmp.assignedShiftId || '',
        assignedShifts: Array.isArray(newEmp.assignedShifts) ? newEmp.assignedShifts : undefined,
        salary: Number(newEmp.salary || newUser?.salary || 24000),
        doj: newEmp.doj || newUser?.doj,
        dob: newEmp.dob || '',
        dobMonth: newEmp.dobMonth || '',
        emePerson: newEmp.emePerson || '',
        emeContact: newEmp.emeContact || '',
        password: newUser?.password || '',
        extraMeta: newEmp.extraMeta || newEmp.extra_meta || {},
        provisionImmediately: Boolean(newUser)
      });

      if (!apiRes || apiRes.ok === false) {
        return {
          ok: false,
          status: apiRes?.status,
          code: apiRes?.code,
          error: apiRes?.error || 'Database persistence rejected by backend.'
        };
      }
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.userGroups(orgKey) }).catch(() => { });
      createdUserRecord = apiRes.user || null;
    } catch (err) {
      console.error('Failed to persist employee to PostgreSQL:', err);
      return { ok: false, error: err.message };
    }

    // 2. Optimistic local update
    setOrgStore(prev => {
      const copy = JSON.parse(JSON.stringify(prev || {}));
      if (!copy[orgKey]) {
        copy[orgKey] = { label: 'Yash Honda', departments: [], locations: null, companyProfile: {} };
      }
      if (!Array.isArray(copy[orgKey].departments)) {
        copy[orgKey].departments = [];
      }

      const depts = copy[orgKey].departments;
      const deptNameUpper = (newEmp.deptName || newEmp.dept || 'WORKSHOP').trim().toUpperCase();
      let dept = depts.find(d => (d.name || '').toUpperCase() === deptNameUpper);
      if (!dept) {
        const deptId = `dept-${deptNameUpper.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        dept = {
          id: deptId,
          name: deptNameUpper,
          badgeColor: 'bg-indigo-600',
          count: '0 Members',
          isExpanded: true,
          employees: []
        };
        depts.push(dept);
      }

      const empToAdd = {
        sl: (dept.employees || []).length + 1,
        punc: String(newEmp.punc || ''),
        empKey: newEmp.empKey || `punc_${newEmp.punc}`,
        name: newEmp.name,
        deptId: dept.id,
        deptName: dept.name,
        desig: newEmp.desig || 'Staff',
        loc: newEmp.loc || 'ALL',
        phone: newEmp.phone || '',
        doj: newEmp.doj || '',
        shift: newEmp.shift || '09:30 - 19:30',
        salary: Number(newEmp.salary || 24000),
        newJoiner: Boolean(newEmp.newJoiner),
        extraMeta: newEmp.extraMeta || newEmp.extra_meta || {},
        extra_meta: newEmp.extraMeta || newEmp.extra_meta || {},
        role: newUser?.role || 'Employee',
        role_key: newUser?.role || 'Employee',
        address: newEmp.extraMeta?.address || '',
        reportingManager: newEmp.extraMeta?.reportingManager || '',
        reportingManagerKey: newEmp.extraMeta?.reportingManagerKey || '',
        days: newEmp.days || {},
        dayDetails: newEmp.dayDetails || {},
        monthlyDays: newEmp.monthlyDays || {},
        monthlyDayDetails: newEmp.monthlyDayDetails || {}
      };

      dept.employees = [...(dept.employees || []), empToAdd];
      dept.count = `${dept.employees.length} Members`;

      return copy;
    });

    // 3. Reload authoritative data from cloud
    await reloadFromCloud();
    return { ok: true, user: createdUserRecord };
  }, [currentOrgKey, reloadFromCloud]);

  const createNewShift = useCallback(async (shiftData) => {
    const res = await createShift({ orgKey: currentOrgKey, ...shiftData });
    if (res && res.ok) {
      await reloadShifts(currentOrgKey);
      await reloadFromCloud();
    }
    return res;
  }, [currentOrgKey, reloadShifts, reloadFromCloud]);

  const editShift = useCallback(async (shiftData) => {
    // Optimistically update shifts state so toggle buttons reflect immediately
    if (shiftData && shiftData.shiftId) {
      setShifts(prev => (prev || []).map(s => {
        if (s.shift_id !== shiftData.shiftId) return s;
        return {
          ...s,
          ...(shiftData.isActive !== undefined ? { is_active: Boolean(shiftData.isActive) } : {}),
          ...(shiftData.name !== undefined ? { name: shiftData.name } : {}),
          ...(shiftData.startTime !== undefined ? { start_time: shiftData.startTime } : {}),
          ...(shiftData.endTime !== undefined ? { end_time: shiftData.endTime } : {})
        };
      }));
    }
    const res = await updateShift({ orgKey: currentOrgKey, ...shiftData });
    if (res && res.ok) {
      await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.shifts(currentOrgKey) });
      await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.orgState(currentOrgKey) });
      await reloadShifts(currentOrgKey);
      await reloadFromCloud(currentOrgKey);
    } else {
      await reloadShifts(currentOrgKey);
    }
    return res;
  }, [currentOrgKey, reloadShifts, reloadFromCloud]);

  const removeShift = useCallback(async (shiftId) => {
    const res = await deleteShift(shiftId, currentOrgKey);
    if (res && res.ok) {
      await reloadShifts(currentOrgKey);
      await reloadFromCloud();
    }
    return res;
  }, [currentOrgKey, reloadShifts, reloadFromCloud]);

  const assignEmployeeShift = useCallback(async (shiftId, empKeys, isDynamicShift = true) => {
    const res = await assignShift({
      orgKey: currentOrgKey,
      shiftId,
      empKeys,
      isDynamicShift
    });
    if (res && res.ok) {
      await reloadShifts(currentOrgKey);
      await reloadFromCloud();
    }
    return res;
  }, [currentOrgKey, reloadShifts, reloadFromCloud]);

  const assignEmployeeMultiShifts = useCallback(async (empKey, assignedShifts) => {
    const res = await assignShift({
      orgKey: currentOrgKey,
      empKey,
      assignedShifts
    });
    if (res && res.ok) {
      await reloadShifts(currentOrgKey);
      await reloadFromCloud();
    }
    return res;
  }, [currentOrgKey, reloadShifts, reloadFromCloud]);

  const saveEmployeeShiftSchedule = useCallback(async (payload) => {
    const res = await saveShiftSchedule({
      orgKey: currentOrgKey,
      ...payload
    });
    if (res && res.ok) {
      await reloadFromCloud();
    }
    return res;
  }, [currentOrgKey, reloadFromCloud]);

  const clearEmployeeShiftSchedule = useCallback(async (empKey, scheduleDate) => {
    const res = await deleteShiftSchedule({
      orgKey: currentOrgKey,
      empKey,
      scheduleDate
    });
    if (res && res.ok) {
      await reloadFromCloud();
    }
    return res;
  }, [currentOrgKey, reloadFromCloud]);

  const applyLeave = useCallback(async (payload) => {
    const res = await createLeaveRequest({
      orgKey: currentOrgKey,
      ...payload
    });
    if (res && res.ok) {
      if (res.demoSandbox && res.leave) {
        setLeaves((prev) => [res.leave, ...(Array.isArray(prev) ? prev : [])]);
      } else {
        await reloadLeaves({ orgKey: currentOrgKey });
      }
    }
    return res;
  }, [currentOrgKey, reloadLeaves]);

  const reviewLeave = useCallback(async (payload) => {
    const res = await actionLeaveRequest({
      orgKey: currentOrgKey,
      ...payload
    });
    if (res && res.ok) {
      const targetId = res.leave?.id || payload.leaveId;
      const fallbackStatus = String(payload.action || '').toUpperCase() === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      setLeaves((prev) =>
        (Array.isArray(prev) ? prev : []).map((l) =>
          l.id === targetId ? (res.leave || { ...l, status: fallbackStatus }) : l
        )
      );
      await Promise.all([
        reloadLeaves({ orgKey: currentOrgKey }),
        reloadFromCloud()
      ]);
    } else {
      await reloadLeaves({ orgKey: currentOrgKey });
    }
    return res;
  }, [currentOrgKey, reloadLeaves, reloadFromCloud]);

  const submitRegularization = useCallback(async (payload) => {
    const res = await createRegularizationRequest({
      orgKey: currentOrgKey,
      ...payload
    });
    if (res && res.ok) {
      if (res.demoSandbox && res.regularization) {
        setRegularizations((prev) => [res.regularization, ...(Array.isArray(prev) ? prev : [])]);
      } else {
        await reloadRegularizations({ orgKey: currentOrgKey });
      }
    }
    return res;
  }, [currentOrgKey, reloadRegularizations]);

  const reviewRegularization = useCallback(async (payload) => {
    const res = await actionRegularizationRequest({
      orgKey: currentOrgKey,
      ...payload
    });
    if (res && res.ok) {
      const targetId = res.regularization?.id || payload.requestId;
      const fallbackStatus = String(payload.action || '').toUpperCase() === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      setRegularizations((prev) =>
        (Array.isArray(prev) ? prev : []).map((r) =>
          r.id === targetId ? (res.regularization || { ...r, status: fallbackStatus }) : r
        )
      );
      await Promise.all([
        reloadRegularizations({ orgKey: currentOrgKey }),
        reloadFromCloud()
      ]);
    } else {
      await reloadRegularizations({ orgKey: currentOrgKey });
    }
    return res;
  }, [currentOrgKey, reloadRegularizations, reloadFromCloud]);

  return (
    <OrgStoreContext.Provider
      value={{
        orgStore,
        setOrgStore,
        currentOrgKey,
        selectedMonthIdx,
        selectedYear,
        setSelectedYear,
        currentActiveDay,
        setCurrentActiveDay,
        currentSuiteView,
        currentAdminTab,
        adminHubOpen,
        setAdminHubOpen,
        shifts,
        shiftsLoading,
        reloadShifts,
        createNewShift,
        editShift,
        removeShift,
        assignEmployeeShift,
        assignEmployeeMultiShifts,
        saveEmployeeShiftSchedule,
        clearEmployeeShiftSchedule,
        leaves,
        leavesLoading,
        reloadLeaves,
        applyLeave,
        reviewLeave,
        regularizations,
        regularizationsLoading,
        reloadRegularizations,
        submitRegularization,
        reviewRegularization,
        cloudSyncState,
        activeDepartments,
        definedDepartments,
        definedDesignations,
        reloadDefinedDeptsAndDesigs,
        allRosterEmployees,
        orgBranches,
        reloadBranches,
        orgHolidays,
        orgExceptions,
        reloadFromCloud,
        switchOrg,
        switchMonth,
        switchView,
        switchAdminTab,
        portalPreviewEmp,
        portalNavOrigin,
        portalSearchQuery,
        setPortalSearchQuery,
        openEmployeeFromPortal,
        returnToEmployeePortal,
        updateCellPunch,
        updateCellNote,
        updateEmployeeMaster,
        addEmployee,
        deleteEmployeeMaster,
        toggleDepartment,
        socketConnected,
        realtimeSignal,
        isRefreshingData,
        refreshAllData
      }}
    >
      {children}
    </OrgStoreContext.Provider>
  );
}

export function useOrgStore() {
  return useContext(OrgStoreContext);
}

/**
 * Re-render trigger for components that own their own copy of server data.
 *
 * @param {string[]} kinds - 'attendance' | 'employee' | 'branch' | 'holiday' | 'shift' |
 *                           'rules' | 'leave' | 'regularization' | 'device' | 'all'
 * @returns {number} increments after a refresh that touched one of those kinds.
 *                   Put it in the dependency list of the effect that loads the data.
 */
export function useRealtimeTick(kinds = []) {
  const ctx = useContext(OrgStoreContext);
  const signal = ctx?.realtimeSignal;
  const wanted = useMemo(() => (Array.isArray(kinds) ? kinds : [kinds]), [JSON.stringify(kinds)]);
  const seenRef = useRef(0);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!signal || signal.n === seenRef.current) return;
    seenRef.current = signal.n;
    const touched = signal.kinds || [];
    const matches = wanted.length === 0
      || touched.some(k => k === 'all' || wanted.includes(k))
      || wanted.includes('all');
    if (matches) setTick(t => t + 1);
  }, [signal, wanted]);

  return tick;
}
