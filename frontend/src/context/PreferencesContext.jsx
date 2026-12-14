// UI Preferences Context (Theme, Readability, Collapsibles)

import React, { createContext, useContext, useState, useEffect } from 'react';
import { READABILITY_MODE_KEY } from '../utils/constants';

const PreferencesContext = createContext(null);

export function PreferencesProvider({ children }) {
  const [readabilityMode, setReadabilityMode] = useState(() => {
    try {
      const saved = localStorage.getItem(READABILITY_MODE_KEY) || 'standard';
      return saved === 'large' ? 'comfort' : saved;
    } catch {
      return 'standard';
    }
  });

  const [isMomExpanded, setIsMomExpanded] = useState(() => {
    try {
      return localStorage.getItem('yash_pref_mom_expanded') === 'true';
    } catch {
      return false;
    }
  });

  const [isTopMoversExpanded, setIsTopMoversExpanded] = useState(() => {
    try {
      return localStorage.getItem('yash_pref_topmovers_expanded') === 'true';
    } catch {
      return false;
    }
  });

  // Apply readability class to document root
  useEffect(() => {
    try {
      document.documentElement.classList.remove('readability-small', 'readability-standard', 'readability-comfort', 'readability-large');
      document.documentElement.classList.add('readability-' + readabilityMode);
      localStorage.setItem(READABILITY_MODE_KEY, readabilityMode);
    } catch {}
  }, [readabilityMode]);

  // Light theme only: dark mode is not offered in this product. The root always
  // carries `light` (global.css styles depend on it) and any stale flag is cleared.
  useEffect(() => {
    try {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
      if (document.body) {
        document.body.classList.remove('dark');
        document.body.classList.add('light');
      }
      localStorage.removeItem('yash_dark_mode');
    } catch {}
  }, []);

  const toggleMom = () => {
    setIsMomExpanded(prev => {
      const next = !prev;
      try { localStorage.setItem('yash_pref_mom_expanded', String(next)); } catch {}
      return next;
    });
  };

  const toggleTopMovers = () => {
    setIsTopMoversExpanded(prev => {
      const next = !prev;
      try { localStorage.setItem('yash_pref_topmovers_expanded', String(next)); } catch {}
      return next;
    });
  };

  return (
    <PreferencesContext.Provider
      value={{
        readabilityMode,
        setReadabilityMode,
        isMomExpanded,
        toggleMom,
        isTopMoversExpanded,
        toggleTopMovers
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}
