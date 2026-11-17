// Authentication & RBAC Governance Context

import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  SESSION_AUTH_KEY,
  CURRENT_USER_KEY,
  PROVISIONED_USERS_KEY,
  RBAC_CONFIG_KEY,
  DEFAULT_PROVISIONED_USERS,
  DEFAULT_RBAC
} from '../utils/constants';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [isAuth, setIsAuth] = useState(() => {
    try {
      return sessionStorage.getItem(SESSION_AUTH_KEY) === 'true';
    } catch {
      return false;
    }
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

  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const stored = localStorage.getItem(CURRENT_USER_KEY);
      if (stored) return JSON.parse(stored);
    } catch {}
    return DEFAULT_PROVISIONED_USERS[0];
  });

  const [rbacConfig, setRbacConfig] = useState(() => {
    try {
      const stored = localStorage.getItem(RBAC_CONFIG_KEY);
      if (stored) return JSON.parse(stored);
    } catch {}
    return DEFAULT_RBAC;
  });

  // Save provisioned users
  useEffect(() => {
    try {
      localStorage.setItem(PROVISIONED_USERS_KEY, JSON.stringify(provisionedUsers));
    } catch (e) {
      console.warn('Failed to save provisioned users:', e);
    }
  }, [provisionedUsers]);

  // Save active current user
  useEffect(() => {
    try {
      if (currentUser) {
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(currentUser));
      }
    } catch {}
  }, [currentUser]);

  // Save RBAC matrix config
  useEffect(() => {
    try {
      localStorage.setItem(RBAC_CONFIG_KEY, JSON.stringify(rbacConfig));
    } catch {}
  }, [rbacConfig]);

  const loginWithPhone = (phoneRaw, rosterEmployees = []) => {
    const phone = String(phoneRaw || '').trim().replace(/[^0-9]/g, '');
    if (!phone) {
      return { success: false, message: 'Please enter a 10-digit mobile number or click a demo account.' };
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
        message: 'Mobile number ' + phone + ' is not registered. Try one of the 4 demo IDs below or register under Setup → Access.'
      };
    }

    try {
      sessionStorage.setItem(SESSION_AUTH_KEY, 'true');
    } catch {}
    setIsAuth(true);
    setCurrentUser(matched);

    return { success: true, user: matched };
  };

  const logout = () => {
    try {
      sessionStorage.removeItem(SESSION_AUTH_KEY);
    } catch {}
    setIsAuth(false);
  };

  const hasRbacPermission = (role, capabilityKey) => {
    if (!role) role = currentUser?.role || 'Employee';
    const grp = rbacConfig[role] || DEFAULT_RBAC[role] || {};
    if (grp.all === true) return true;
    return Boolean(grp[capabilityKey]);
  };

  const updatePassword = (phone, newPassword) => {
    setProvisionedUsers(prev => prev.map(u => {
      const uPhone = String(u.phone || '').trim().replace(/[^0-9]/g, '');
      if (uPhone === phone || uPhone.endsWith(phone)) {
        return { ...u, password: newPassword, mustChangePassword: false };
      }
      return u;
    }));
  };

  return (
    <AuthContext.Provider
      value={{
        isAuth,
        currentUser,
        provisionedUsers,
        setProvisionedUsers,
        setCurrentUser,
        rbacConfig,
        setRbacConfig,
        loginWithPhone,
        logout,
        hasRbacPermission,
        updatePassword
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
