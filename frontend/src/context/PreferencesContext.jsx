// UI Preferences Context (Theme, Readability, Collapsibles)

import React, { createContext, useContext, useState, useEffect } from 'react';
import { READABILITY_MODE_KEY, DARK_MODE_KEY } from '../utils/constants';

const PreferencesContext = createContext(null);

export function PreferencesProvider({ children }) {
  const [readabilityMode, setReadabilityMode] = useState(() => {
    try {
      return localStorage.getItem(READABILITY_MODE_KEY) || 'standard';
    } catch {
      return 'standard';
    }
  });

  const [isDarkMode, setIsDarkMode] = useState(() => {
    try {
      return localStorage.getItem(DARK_MODE_KEY) === 'dark' || document.documentElement.classList.contains('dark');
    } catch {
      return false;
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

  // Apply dark mode class to document root
  useEffect(() => {
    try {
      if (isDarkMode) {
        document.documentElement.classList.add('dark');
        document.documentElement.classList.remove('light');
        localStorage.setItem(DARK_MODE_KEY, 'dark');
      } else {
        document.documentElement.classList.remove('dark');
        document.documentElement.classList.add('light');
        localStorage.setItem(DARK_MODE_KEY, 'light');
      }
    } catch {}
  }, [isDarkMode]);

  const toggleTheme = () => setIsDarkMode(prev => !prev);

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
        isDarkMode,
        toggleTheme,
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
