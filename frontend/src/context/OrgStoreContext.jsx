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
  'Sasangenagar': 'Sasangenagar'
};

export function normalizeLocation(rawLoc, empIdx = 0) {
  if (!rawLoc) return DEALERSHIP_LOCATIONS[empIdx % DEALERSHIP_LOCATIONS.length];
  const trimmed = String(rawLoc).trim();
  if (trimmed === 'ALL' || trimmed === 'Main Facility' || trimmed === 'HQ') {
    return DEALERSHIP_LOCATIONS[empIdx % DEALERSHIP_LOCATIONS.length];
  }
  return CANONICAL_LOC_MAP[trimmed] || trimmed;
}
import { fetchState, postState, createEmployee, updateEmployee, deleteEmployee } from '../api/apiClient';
import { recalculateEmployeeWithRules } from '../utils/attendanceCalculations';
import { useRules } from './RulesContext';
import { useAuth } from './AuthContext';
import { getEmployeeKey } from '../utils/dateHelpers';
import { useAttendanceSocket } from '../hooks/useAttendanceSocket';

const OrgStoreContext = createContext(null);

function getDefaultOrgStore() {
  const yashDepts = (typeof window !== 'undefined' && window.DEFAULT_YASH_DEPARTMENTS)
    ? JSON.parse(JSON.stringify(window.DEFAULT_YASH_DEPARTMENTS))
    : [];
  const hairportDepts = (typeof window !== 'undefined' && window.DEFAULT_HAIRPORT_DEPARTMENTS)
    ? JSON.parse(JSON.stringify(window.DEFAULT_HAIRPORT_DEPARTMENTS))
    : [];
  return {
    yashhonda: { departments: yashDepts, locations: null, companyProfile: {} },
    hairport: { departments: hairportDepts, locations: null, companyProfile: {} },
    investment: { departments: [], locations: null, companyProfile: {} }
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
        Object.keys(def).forEach(k => {
          if (!p[k] || !Array.isArray(p[k].departments)) {
            p[k] = def[k];
          }
        });
        return p;
      }
    }
  } catch (e) {
    console.warn('Failed to load org store from localStorage:', e);
  }
  return getDefaultOrgStore();
}

function determineInitialMonthIdx() {
  try {
    const saved = localStorage.getItem(SELECTED_MONTH_KEY);
    if (saved !== null && saved !== '') {
      const idx = parseInt(saved, 10);
      if (!isNaN(idx) && idx >= 0 && idx < 12) return idx;
    }
  } catch (e) { }

  return ACTIVE_MONTH_IDX;
}

function determineInitialYear() {
  try {
    const saved = localStorage.getItem(SELECTED_YEAR_KEY);
    if (saved !== null && saved !== '') {
      const y = parseInt(saved, 10);
      if (!isNaN(y) && y >= 2020 && y <= 2035) return y;
    }
  } catch (e) { }

  return CURRENT_YEAR;
}

export function OrgStoreProvider({ children }) {
  const { rules } = useRules();
  const authContext = useAuth();
  const isAuth = authContext ? authContext.isAuth : false;
  const mustChangePassword = authContext ? authContext.mustChangePassword : false;

  const [orgStore, setOrgStore] = useState(loadInitialOrgStore);
  const [currentOrgKey, setCurrentOrgKey] = useState(() => {
    try {
      const saved = localStorage.getItem(ORG_SEL_KEY);
      if (saved && (saved === 'yashhonda' || saved === 'hairport' || saved === 'investment')) return saved;
    } catch { }
    return 'yashhonda';
  });

  const [selectedMonthIdx, setSelectedMonthIdx] = useState(determineInitialMonthIdx);
  const [selectedYear, setSelectedYear] = useState(determineInitialYear);
  const [currentActiveDay, setCurrentActiveDay] = useState(ACTIVE_DAY_IN_MONTH);
  const [currentSuiteView, setCurrentSuiteView] = useState('executive-muster'); // 'executive-muster' | 'muster-matrix' | 'ceo-bento' | 'admin-panel' | 'employee-portal'
  const [currentAdminTab, setCurrentAdminTab] = useState('master');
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

  // Persist orgStore to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(ORG_STORE_KEY, JSON.stringify(orgStore));
    } catch (e) {
      console.warn('LocalStorage save warning:', e);
    }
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

  // Cloud state hydration triggered on authentication & when session is active
  const reloadFromCloud = useCallback(async () => {
    try {
      const data = await fetchState();
      if (!data || !data.ok) return null;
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
      }
      return data;
    } catch (e) {
      console.warn('reloadFromCloud failed:', e);
      return null;
    }
  }, []);

  useEffect(() => {
    if (!isAuth || mustChangePassword) return;
    reloadFromCloud();
  }, [isAuth, mustChangePassword, reloadFromCloud]);

  // Real-Time Attendance Synchronization via WebSocket (Master Step 5.9)
  const isReloadingRef = useRef(false);
  const pendingReloadRef = useRef(false);

  const handleSocketAttendanceUpdated = useCallback(async (event) => {
    // Filter out events for other organizations
    if (event && event.orgKey && currentOrgKey && event.orgKey.toLowerCase() !== currentOrgKey.toLowerCase()) {
      return;
    }

    // In-flight guard: prevent excessive overlapping fetches
    if (isReloadingRef.current) {
      pendingReloadRef.current = true;
      return;
    }

    isReloadingRef.current = true;
    try {
      await reloadFromCloud();
    } finally {
      isReloadingRef.current = false;
      // If another update event arrived while fetch was in-flight, trigger a single follow-up
      if (pendingReloadRef.current) {
        pendingReloadRef.current = false;
        reloadFromCloud().catch(() => { });
      }
    }
  }, [currentOrgKey, reloadFromCloud]);

  const { isConnected: socketConnected } = useAttendanceSocket({
    enabled: isAuth && !mustChangePassword,
    orgKey: currentOrgKey,
    onAttendanceUpdated: handleSocketAttendanceUpdated
  });

  // Debounced cloud persistence
  const scheduleCloudSync = useCallback((storeToSync) => {
    if (!cloudSyncState.dbConfigured) return;
    const timer = setTimeout(() => {
      postState({
        year: CURRENT_YEAR,
        orgStore: storeToSync,
        actor: 'Admin',
        auditAction: 'UI State Change'
      });
    }, 1200);
    return () => clearTimeout(timer);
  }, [cloudSyncState.dbConfigured]);

  const switchOrg = useCallback((orgKey) => {
    if (orgStore[orgKey]) {
      setCurrentOrgKey(orgKey);
    }
  }, [orgStore]);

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

  const switchView = useCallback((view, subTab) => {
    setCurrentSuiteView(view);
    if (subTab) setCurrentAdminTab(subTab);
  }, []);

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
    const isTargetYear = (yr === Number(CURRENT_YEAR));

    // Deep clone and sync month-scoped days
    return rawDepts.map(dept => {
      const clonedDept = { ...dept, employees: [] };
      clonedDept.employees = (dept.employees || []).map((rawEmp, empIdx) => {
        const normalizedLoc = normalizeLocation(rawEmp.loc, empIdx);
        const emp = { ...rawEmp, loc: normalizedLoc, _monthIdx: selectedMonthIdx, _year: yr };
        if (isTargetYear && emp.monthlyDays && (emp.monthlyDays[mStr] !== undefined || emp.monthlyDays[selectedMonthIdx] !== undefined)) {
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
        return recalculateEmployeeWithRules(emp, rules, selectedMonthIdx, daysInMonth);
      });
      return clonedDept;
    });
  }, [orgStore, currentOrgKey, selectedMonthIdx, selectedYear, rules]);

  // Flat list of all employees in current org
  const allRosterEmployees = useMemo(() => {
    const list = [];
    activeDepartments.forEach(d => {
      (d.employees || []).forEach(e => {
        list.push({ ...e, _deptName: d.name, _deptId: d.id, _deptBadge: d.badgeColor });
      });
    });
    return list;
  }, [activeDepartments]);

  // Update a single employee day punch
  const updateCellPunch = useCallback((empKey, dayNum, newCode) => {
    setOrgStore(prev => {
      const copy = JSON.parse(JSON.stringify(prev));
      const org = copy[currentOrgKey];
      if (!org || !org.departments) return prev;
      const mStr = String(selectedMonthIdx);

      let found = false;
      org.departments.forEach(dept => {
        (dept.employees || []).forEach(emp => {
          const k = getEmployeeKey(emp);
          if (k === empKey || String(emp.punc) === String(empKey)) {
            if (!emp.days) emp.days = {};
            emp.days[String(dayNum)] = newCode;
            if (!emp.monthlyDays) emp.monthlyDays = {};
            if (!emp.monthlyDays[mStr]) emp.monthlyDays[mStr] = {};
            emp.monthlyDays[mStr][String(dayNum)] = newCode;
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

    // 1. Optimistic UI update
    setOrgStore(prev => {
      const copy = JSON.parse(JSON.stringify(prev));
      const org = copy[orgKey];
      if (!org || !org.departments) return prev;

      org.departments.forEach(dept => {
        (dept.employees || []).forEach(emp => {
          const k = getEmployeeKey(emp);
          if (k === empKey || String(emp.punc) === String(empKey)) {
            Object.assign(emp, updatedFields);
          }
        });
      });
      return copy;
    });

    // 2. Direct PostgreSQL persistence via API
    try {
      const res = await updateEmployee({
        orgKey,
        empKey,
        ...updatedFields
      });
      if (res && res.ok) {
        await reloadFromCloud();
      }
      return res;
    } catch (err) {
      console.warn('Direct PostgreSQL employee update warning:', err);
      // Fallback to state sync
      scheduleCloudSync(orgStore);
      return { ok: false, error: err.message };
    }
  }, [currentOrgKey, orgStore, reloadFromCloud, scheduleCloudSync]);

  // Delete employee directly from PostgreSQL
  const deleteEmployeeMaster = useCallback(async (empKey) => {
    const orgKey = currentOrgKey || 'yashhonda';
    try {
      const res = await deleteEmployee(empKey, orgKey);
      if (res && res.ok) {
        setOrgStore(prev => {
          const copy = JSON.parse(JSON.stringify(prev));
          const org = copy[orgKey];
          if (!org || !org.departments) return prev;

          org.departments.forEach(dept => {
            dept.employees = (dept.employees || []).filter(emp => {
              const k = getEmployeeKey(emp);
              return k !== empKey && String(emp.punc) !== String(empKey);
            });
            dept.count = `${dept.employees.length} Members`;
          });
          return copy;
        });
        await reloadFromCloud();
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
        salary: Number(newEmp.salary || newUser?.salary || 24000),
        doj: newEmp.doj || newUser?.doj,
        provisionImmediately: Boolean(newUser)
      });

      if (!apiRes || apiRes.ok === false) {
        return { ok: false, error: apiRes?.error || 'Database persistence rejected by backend.' };
      }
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
    return { ok: true };
  }, [currentOrgKey, reloadFromCloud]);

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
        cloudSyncState,
        activeDepartments,
        allRosterEmployees,
        reloadFromCloud,
        switchOrg,
        switchMonth,
        switchView,
        switchAdminTab,
        updateCellPunch,
        updateEmployeeMaster,
        addEmployee,
        deleteEmployeeMaster,
        toggleDepartment,
        socketConnected
      }}
    >
      {children}
    </OrgStoreContext.Provider>
  );
}

export function useOrgStore() {
  return useContext(OrgStoreContext);
}
