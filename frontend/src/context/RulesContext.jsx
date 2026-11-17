// Attendance Rules Context matching dashboard-v1.html verbatim

import React, { createContext, useContext, useState, useEffect } from 'react';
import { ATTENDANCE_RULES_KEY, DEFAULT_ATTENDANCE_RULES } from '../utils/constants';

const RulesContext = createContext(null);

export function RulesProvider({ children }) {
  const [rules, setRules] = useState(() => {
    try {
      const stored = localStorage.getItem(ATTENDANCE_RULES_KEY);
      if (stored) {
        return { ...DEFAULT_ATTENDANCE_RULES, ...JSON.parse(stored) };
      }
    } catch (e) {
      console.warn('Failed to parse attendance rules from localStorage', e);
    }
    return DEFAULT_ATTENDANCE_RULES;
  });

  const saveRules = (newRules) => {
    const merged = { ...DEFAULT_ATTENDANCE_RULES, ...newRules };
    setRules(merged);
    try {
      localStorage.setItem(ATTENDANCE_RULES_KEY, JSON.stringify(merged));
    } catch (e) {
      console.error('Failed to save rules to localStorage', e);
    }
  };

  const updateRule = (key, value) => {
    saveRules({ ...rules, [key]: value });
  };

  return (
    <RulesContext.Provider value={{ rules, saveRules, updateRule }}>
      {children}
    </RulesContext.Provider>
  );
}

export function useRules() {
  return useContext(RulesContext);
}
