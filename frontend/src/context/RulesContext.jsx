// Attendance Rules Context — PostgreSQL-persisted via /api/rules with localStorage cache fallback

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { ATTENDANCE_RULES_KEY, DEFAULT_ATTENDANCE_RULES } from '../utils/constants';
import { fetchAttendanceRules, updateAttendanceRules } from '../api/apiClient';
import { useAuth } from './AuthContext';

const RulesContext = createContext(null);

function getCacheKey(orgKey) {
  return orgKey ? `${ATTENDANCE_RULES_KEY}.${String(orgKey).toLowerCase()}` : ATTENDANCE_RULES_KEY;
}

function normalizeMergedRules(raw) {
  const merged = { ...DEFAULT_ATTENDANCE_RULES, ...(raw || {}) };
  const rawCount = Number(merged.absentToWoCount ?? DEFAULT_ATTENDANCE_RULES.absentToWoCount);
  const safeCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.min(12, Math.floor(rawCount)) : 0;
  return {
    ...merged,
    absentToWoCount: safeCount,
    enableAbsentToWo: safeCount > 0
  };
}

export function RulesProvider({ children }) {
  const { isAuth, mustChangePassword, currentUser } = useAuth();
  const [activeOrgKey, setActiveOrgKey] = useState(() => (currentUser?.orgKey || 'yashhonda'));
  const [rulesLoading, setRulesLoading] = useState(false);
  const [rulesSaving, setRulesSaving] = useState(false);

  const [rules, setRules] = useState(() => {
    try {
      const stored = localStorage.getItem(getCacheKey(currentUser?.orgKey || 'yashhonda')) || localStorage.getItem(ATTENDANCE_RULES_KEY);
      if (stored) {
        return normalizeMergedRules(JSON.parse(stored));
      }
    } catch (e) {
      console.warn('Failed to parse attendance rules from localStorage', e);
    }
    return normalizeMergedRules(DEFAULT_ATTENDANCE_RULES);
  });

  const loadOrgRules = useCallback(async (orgKey) => {
    const targetOrg = String(orgKey || activeOrgKey || 'yashhonda').toLowerCase().trim();
    setActiveOrgKey(targetOrg);
    if (!isAuth || mustChangePassword) return null;

    setRulesLoading(true);
    try {
      const res = await fetchAttendanceRules(targetOrg);
      if (res && res.ok && res.rules) {
        const merged = normalizeMergedRules(res.rules);
        setRules(merged);
        try {
          localStorage.setItem(getCacheKey(targetOrg), JSON.stringify(merged));
          localStorage.setItem(ATTENDANCE_RULES_KEY, JSON.stringify(merged));
        } catch {}
        return merged;
      }
    } catch (e) {
      console.warn('Failed to fetch attendance rules from backend:', e);
    } finally {
      setRulesLoading(false);
    }
    return null;
  }, [activeOrgKey, isAuth, mustChangePassword]);

  useEffect(() => {
    if (isAuth && !mustChangePassword) {
      loadOrgRules(activeOrgKey || currentUser?.orgKey || 'yashhonda');
    }
  }, [isAuth, mustChangePassword, activeOrgKey, currentUser?.orgKey, loadOrgRules]);

  const saveRules = useCallback(async (newRules, orgKey) => {
    const targetOrg = String(orgKey || activeOrgKey || currentUser?.orgKey || 'yashhonda').toLowerCase().trim();
    const merged = normalizeMergedRules(newRules);

    if (!isAuth) {
      setRules(merged);
      try { localStorage.setItem(getCacheKey(targetOrg), JSON.stringify(merged)); } catch {}
      return { ok: true, rules: merged };
    }

    setRulesSaving(true);
    try {
      const res = await updateAttendanceRules({ orgKey: targetOrg, ...merged });
      if (!res || res.ok === false) {
        return {
          ok: false,
          status: res?.status,
          error: res?.message || res?.error || 'Failed to save attendance rules.'
        };
      }
      const savedMerged = normalizeMergedRules(res.rules || merged);
      setRules(savedMerged);
      try {
        localStorage.setItem(getCacheKey(targetOrg), JSON.stringify(savedMerged));
        localStorage.setItem(ATTENDANCE_RULES_KEY, JSON.stringify(savedMerged));
      } catch {}
      return { ok: true, rules: savedMerged, message: res.message };
    } catch (e) {
      return { ok: false, error: e?.message || 'Network error while saving attendance rules.' };
    } finally {
      setRulesSaving(false);
    }
  }, [activeOrgKey, currentUser?.orgKey, isAuth]);

  const updateRule = useCallback((key, value) => {
    return saveRules({ ...rules, [key]: value });
  }, [rules, saveRules]);

  return (
    <RulesContext.Provider value={{ rules, rulesLoading, rulesSaving, loadOrgRules, saveRules, updateRule }}>
      {children}
    </RulesContext.Provider>
  );
}

export function useRules() {
  return useContext(RulesContext);
}
