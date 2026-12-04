// Authentication & RBAC Governance Context
// Implements RFC 7519 JWT Session Management & Native PostgreSQL RBAC

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  SESSION_AUTH_KEY,
  CURRENT_USER_KEY,
  PROVISIONED_USERS_KEY,
  RBAC_CONFIG_KEY,
  DEFAULT_PROVISIONED_USERS,
  DEFAULT_RBAC
} from '../utils/constants';
import {
  getAuthToken,
  setAuthToken,
  clearAuthToken,
  login as apiLogin,
  changePassword as apiChangePassword,
  fetchRbacConfig,
  updateRbacConfig
} from '../api/apiClient';

const AuthContext = createContext(null);

const SOVEREIGN_ROLES = new Set(['super_admin', 'admin', 'ceo', 'owner']);

export function AuthProvider({ children }) {
  const [authTokenState, setAuthTokenState] = useState(() => getAuthToken());

  const [isAuth, setIsAuth] = useState(() => {
    try {
      const hasToken = Boolean(getAuthToken());
      const hasSession = localStorage.getItem(SESSION_AUTH_KEY) === 'true' || sessionStorage.getItem(SESSION_AUTH_KEY) === 'true';
      return hasToken && hasSession;
    } catch {
      return false;
    }
  });

  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const localStored = localStorage.getItem(CURRENT_USER_KEY);
      if (localStored) return JSON.parse(localStored);
      const sessionStored = sessionStorage.getItem(CURRENT_USER_KEY);
      if (sessionStored) return JSON.parse(sessionStored);
    } catch {}
    return null;
  });

  const [mustChangePassword, setMustChangePassword] = useState(() => {
    try {
      if (localStorage.getItem('yashAttSuite.mustChangePassword') === 'true' || sessionStorage.getItem('yashAttSuite.mustChangePassword') === 'true') {
        return true;
      }
      const localStored = localStorage.getItem(CURRENT_USER_KEY) || sessionStorage.getItem(CURRENT_USER_KEY);
      if (localStored) {
        const u = JSON.parse(localStored);
        return Boolean(u.mustChangePassword);
      }
    } catch {}
    return false;
  });

  const [provisionedUsers, setProvisionedUsers] = useState(() => {
    try {
      const stored = localStorage.getItem(PROVISIONED_USERS_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch (e) {
      console.warn('Error loading provisioned users:', e);
    }
    return DEFAULT_PROVISIONED_USERS;
  });

  const [rbacConfig, setRbacConfig] = useState(() => {
    try {
      const stored = localStorage.getItem(RBAC_CONFIG_KEY);
      if (stored) return JSON.parse(stored);
    } catch {}
    return DEFAULT_RBAC;
  });

  // Global 401 Session Interceptor Listener
  useEffect(() => {
    const handleUnauthorized = () => {
      console.info('[AuthContext] Session expired or invalid (HTTP 401). Resetting auth state.');
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('yash:notify', {
          detail: {
            type: 'warning',
            message: 'Your session has expired. Please sign in again.',
            duration: 6000
          }
        }));
      }
      logout();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('yash:auth_unauthorized', handleUnauthorized);
      return () => window.removeEventListener('yash:auth_unauthorized', handleUnauthorized);
    }
  }, []);

  // Sync active user to localStorage (persists across browser restarts for 30 days)
  useEffect(() => {
    try {
      if (currentUser && isAuth) {
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(currentUser));
        localStorage.setItem(SESSION_AUTH_KEY, 'true');
        localStorage.setItem('yashAttSuite.mustChangePassword', String(Boolean(mustChangePassword)));
      }
    } catch {}
  }, [currentUser, isAuth, mustChangePassword]);

  // Persist RBAC matrix config to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(RBAC_CONFIG_KEY, JSON.stringify(rbacConfig));
    } catch {}
  }, [rbacConfig]);

  const [managerScopes, setManagerScopes] = useState({});

  // Load org-scoped RBAC matrix & manager scopes from PostgreSQL when authenticated
  useEffect(() => {
    if (!isAuth || mustChangePassword) return;
    let cancelled = false;
    const targetOrg = currentUser?.orgKey || 'yashhonda';

    fetchRbacConfig(targetOrg)
      .then((res) => {
        if (cancelled || !res || !res.ok || !res.rbacMatrix) return;
        const merged = {
          ...DEFAULT_RBAC,
          ...res.rbacMatrix,
          Admin: {
            ...(DEFAULT_RBAC.Admin || {}),
            ...(res.rbacMatrix?.Admin || {}),
            all: true
          },
          Employee: { ...(DEFAULT_RBAC.Employee || {}) }
        };
        setRbacConfig(merged);
        if (res.managerScopes && typeof res.managerScopes === 'object') {
          setManagerScopes(res.managerScopes);
        }
      })
      .catch(() => {
        // Keep localStorage / DEFAULT_RBAC fallback
      });

    return () => {
      cancelled = true;
    };
  }, [isAuth, mustChangePassword, currentUser?.orgKey]);

  const saveRbacConfig = useCallback(async (nextMatrix, nextScopes = null) => {
    const targetOrg = currentUser?.orgKey || 'yashhonda';
    const lockedMatrix = {
      ...DEFAULT_RBAC,
      ...(nextMatrix || rbacConfig),
      Admin: {
        ...(DEFAULT_RBAC.Admin || {}),
        ...((nextMatrix || rbacConfig)?.Admin || {}),
        all: true
      },
      Employee: { ...(DEFAULT_RBAC.Employee || {}) }
    };

    const payload = {
      orgKey: targetOrg,
      rbacMatrix: lockedMatrix
    };
    if (nextScopes && typeof nextScopes === 'object') {
      payload.managerScopes = nextScopes;
    }

    const res = await updateRbacConfig(payload);
    if (res && res.ok) {
      const savedMatrix = {
        ...DEFAULT_RBAC,
        ...(res.rbacMatrix || lockedMatrix),
        Employee: { ...(DEFAULT_RBAC.Employee || {}) }
      };
      setRbacConfig(savedMatrix);
      if (res.managerScopes && typeof res.managerScopes === 'object') {
        setManagerScopes(res.managerScopes);
      } else if (nextScopes) {
        setManagerScopes(nextScopes);
      }
      try {
        localStorage.setItem(RBAC_CONFIG_KEY, JSON.stringify(savedMatrix));
      } catch {}
    }
    return res;
  }, [currentUser?.orgKey, rbacConfig]);

  // Persist provisioned users to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(PROVISIONED_USERS_KEY, JSON.stringify(provisionedUsers));
    } catch (e) {
      console.warn('Failed to save provisioned users:', e);
    }
  }, [provisionedUsers]);

  /**
   * Real Backend Authentication
   * Authenticates with POST /api/auth/login using phone number and password.
   */
  const login = async (phone, password, mfaCode) => {
    const cleanPhone = String(phone || '').trim();
    const cleanPassword = String(password || '');

    if (!cleanPhone || !cleanPassword) {
      return {
        success: false,
        message: 'Phone number and password are required.'
      };
    }

    try {
      const res = await apiLogin(cleanPhone, cleanPassword, mfaCode);

      if (!res.ok) {
        return {
          success: false,
          mfaRequired: Boolean(res.mfaRequired),
          message: res.error || 'Authentication failed. Please verify credentials.'
        };
      }

      const user = res.user;
      const isMustChange = false;

      // Store token & session state
      setAuthToken(res.token);
      setAuthTokenState(res.token);
      setCurrentUser(user);
      setIsAuth(true);
      setMustChangePassword(isMustChange);

      try {
        localStorage.setItem(SESSION_AUTH_KEY, 'true');
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user));
        localStorage.setItem('yashAttSuite.mustChangePassword', String(isMustChange));
      } catch {}

      return {
        success: true,
        user,
        mustChangePassword: isMustChange
      };
    } catch (err) {
      console.error('[AuthContext] Login error:', err);
      return {
        success: false,
        message: err.message || 'Unable to connect to authentication server.'
      };
    }
  };

  /**
   * Mandatory / Voluntary Password Setup & Change Flow
   * Calls POST /api/auth/change-password with current and new password.
   */
  const changeUserPassword = async (currentPassword, newPassword) => {
    if (!newPassword || newPassword.length < 6) {
      return {
        success: false,
        message: 'New password must be at least 6 characters long.'
      };
    }

    try {
      const res = await apiChangePassword(currentPassword, newPassword);

      if (!res.ok) {
        return {
          success: false,
          message: res.error || 'Failed to update password.'
        };
      }

      // Password updated successfully: clear mustChangePassword state
      setMustChangePassword(false);
      try {
        localStorage.setItem('yashAttSuite.mustChangePassword', 'false');
        sessionStorage.removeItem('yashAttSuite.mustChangePassword');
      } catch {}

      if (res.user) {
        setCurrentUser(prev => ({
          ...(prev || {}),
          ...res.user,
          mustChangePassword: false
        }));
      } else {
        setCurrentUser(prev => prev ? { ...prev, mustChangePassword: false } : null);
      }

      return {
        success: true,
        message: res.message || 'Password updated successfully.'
      };
    } catch (err) {
      console.error('[AuthContext] Password change error:', err);
      return {
        success: false,
        message: err.message || 'Network error during password update.'
      };
    }
  };

  /**
   * Logout and clear all session tokens & credentials.
   */
  const logout = useCallback(() => {
    clearAuthToken();
    setAuthTokenState(null);
    setIsAuth(false);
    setCurrentUser(null);
    setMustChangePassword(false);

    try {
      localStorage.removeItem(SESSION_AUTH_KEY);
      localStorage.removeItem(CURRENT_USER_KEY);
      localStorage.removeItem('yashAttSuite.mustChangePassword');
      sessionStorage.removeItem(SESSION_AUTH_KEY);
      sessionStorage.removeItem(CURRENT_USER_KEY);
      sessionStorage.removeItem('yashAttSuite.mustChangePassword');
    } catch {}
  }, []);

  /**
   * RBAC Capability Checker
   */
  const hasRbacPermission = useCallback((role, capabilityKey) => {
    if (!role) role = currentUser?.role || 'Employee';
    const roleKey = String(role).trim();
    const roleLower = roleKey.toLowerCase();
    if (roleLower === 'super_admin' || roleLower === 'owner' || roleLower === 'ceo') return true;
    const grp = rbacConfig[roleKey] || DEFAULT_RBAC[roleKey] || {};
    if (capabilityKey === 'admin_canDelete') {
      return roleLower === 'admin' && Boolean(grp.admin_canDelete);
    }
    // Admin has full permissions (same as Owner) across all modules except deletion (admin_canDelete)
    if (roleLower === 'admin') return true;
    if (grp.all === true) return true;
    return Boolean(grp[capabilityKey]);
  }, [currentUser, rbacConfig]);

  const canDelete = Boolean(
    hasRbacPermission(currentUser?.role, 'admin_canDelete') ||
    ['super_admin', 'owner', 'ceo'].includes(String(currentUser?.role || '').trim().toLowerCase())
  );

  /**
   * Organization Scoping Policy:
   * Only Sovereign roles (Admin, CEO, Owner) may switch organizations freely.
   */
  const canSwitchOrganization = useCallback((role) => {
    const activeRole = String(role || currentUser?.role || '').trim().toLowerCase();
    return SOVEREIGN_ROLES.has(activeRole);
  }, [currentUser]);

  /**
   * Offline / Legacy Phone-Only Login Fallback (Used when offline/mock mode)
   */
  const loginWithPhone = (phoneRaw, rosterEmployees = []) => {
    const phone = String(phoneRaw || '').trim().replace(/[^0-9]/g, '');
    if (!phone) {
      return { success: false, message: 'Please enter a 10-digit mobile number.' };
    }

    let matched = provisionedUsers.find(u => {
      const uPhone = String(u.phone || '').trim().replace(/[^0-9]/g, '');
      return uPhone === phone || uPhone.endsWith(phone) || phone.endsWith(uPhone);
    });

    if (!matched && rosterEmployees && rosterEmployees.length > 0) {
      const rEmp = rosterEmployees.find(e => {
        const ePhone = String(e.phone || '').trim().replace(/[^0-9]/g, '');
        return ePhone && (ePhone === phone || ePhone.endsWith(phone) || phone.endsWith(ePhone));
      });
      if (rEmp) {
        matched = {
          id: 'EMP-' + (rEmp.punc || Date.now()),
          empKey: rEmp.empKey || ('punc_' + rEmp.punc),
          orgKey: 'yashhonda',
          name: rEmp.name || 'Staff Member',
          phone: phone,
          role: 'Employee',
          location: rEmp.loc || 'HQ',
          dept: rEmp._deptName || rEmp.dept || 'General',
          desig: rEmp.desig || 'Staff',
          punch: rEmp.punc || '',
          doj: rEmp.doj || '',
          salary: rEmp.salary || 0,
          mustChangePassword: false
        };
        setProvisionedUsers(prev => [...prev, matched]);
      }
    }

    if (!matched) {
      return {
        success: false,
        message: 'Mobile number ' + phone + ' is not registered.'
      };
    }

    try {
      localStorage.setItem(SESSION_AUTH_KEY, 'true');
    } catch {}
    setIsAuth(true);
    setCurrentUser(matched);

    return { success: true, user: matched };
  };

  return (
    <AuthContext.Provider
      value={{
        isAuth,
        authToken: authTokenState,
        currentUser,
        mustChangePassword,
        provisionedUsers,
        setProvisionedUsers,
        setCurrentUser,
        rbacConfig,
        setRbacConfig,
        saveRbacConfig,
        managerScopes,
        login,
        changeUserPassword,
        logout,
        hasRbacPermission,
        canDelete,
        canSwitchOrganization,
        loginWithPhone
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
