// Centralized Client-side API Service Client with RFC 7519 JWT Authentication

export const AUTH_TOKEN_KEY = 'yashAttSuite.authToken';

let inMemoryAuthToken = null;

/**
 * Retrieve the current authentication JWT token from memory or sessionStorage.
 */
export function getAuthToken() {
  if (inMemoryAuthToken) return inMemoryAuthToken;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const stored = sessionStorage.getItem(AUTH_TOKEN_KEY);
      if (stored) {
        inMemoryAuthToken = stored;
        return stored;
      }
    }
  } catch (e) {
    console.warn('[apiClient] Failed to read auth token from sessionStorage:', e);
  }
  return null;
}

/**
 * Store the JWT authentication token in memory and sessionStorage.
 * Pass null or empty string to clear the token.
 */
export function setAuthToken(token) {
  inMemoryAuthToken = token || null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (token) {
        sessionStorage.setItem(AUTH_TOKEN_KEY, token);
      } else {
        sessionStorage.removeItem(AUTH_TOKEN_KEY);
      }
    }
  } catch (e) {
    console.warn('[apiClient] Failed to persist auth token:', e);
  }
}

/**
 * Clear the current authentication token.
 */
export function clearAuthToken() {
  setAuthToken(null);
}

/**
 * Notify subscribers that an authentication 401 error occurred (session expired or invalid).
 */
export function notifyUnauthorized() {
  clearAuthToken();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('yash:auth_unauthorized'));
  }
}

/**
 * Authenticated API Fetch Wrapper
 * - Attaches RFC 7519 Bearer token when available
 * - Automatically dispatches 401 unauthorized session expiration
 * - Gracefully handles 403 forbidden responses without clearing valid sessions
 */
export async function apiFetch(endpoint, options = {}) {
  const token = getAuthToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const res = await fetch(endpoint, {
      ...options,
      headers
    });

    // 401 Unauthorized -> Token expired, missing, or invalid
    if (res.status === 401) {
      const errData = await res.json().catch(() => ({}));
      notifyUnauthorized();
      return {
        ok: false,
        status: 401,
        unauthorized: true,
        error: errData.error || 'Authentication required or session expired. Please sign in again.'
      };
    }

    // 403 Forbidden -> Role restriction or mustChangePassword lock
    if (res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      return {
        ok: false,
        status: 403,
        forbidden: true,
        mustChangePassword: Boolean(errData.mustChangePassword),
        error: errData.error || 'Access denied: You do not have permission for this resource.'
      };
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data.error || `HTTP error ${res.status}`,
        ...data
      };
    }

    return data;
  } catch (err) {
    console.warn(`[apiClient] Network error on ${endpoint}:`, err);
    return {
      ok: false,
      error: err.message || 'Network error occurred. Please verify your connection.'
    };
  }
}

/**
 * Authenticate with backend using phone number and password.
 * POST /api/auth/login
 */
export async function login(phone, password) {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, password })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        status: res.status,
        error: data.error || 'Authentication failed. Please check phone number and password.'
      };
    }

    if (data.token) {
      setAuthToken(data.token);
    }

    return data;
  } catch (err) {
    console.warn('[apiClient] Login error:', err);
    return {
      ok: false,
      error: err.message || 'Unable to connect to authentication server.'
    };
  }
}

/**
 * Change or set account password.
 * POST /api/auth/change-password
 */
export async function changePassword(currentPassword, newPassword) {
  const result = await apiFetch('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword })
  });

  if (result && result.ok && result.token) {
    setAuthToken(result.token);
  }

  return result;
}

/**
 * Health check endpoint (public).
 */
export async function fetchHealth() {
  try {
    const res = await fetch('/api/health');
    return await res.json();
  } catch (err) {
    console.warn('[apiClient] Health check error:', err);
    return { ok: false, error: err.message };
  }
}

/**
 * Hydrate state from backend database.
 * GET /api/state or /api/state?org=...
 */
export async function fetchState(orgKey) {
  const url = orgKey ? `/api/state?org=${encodeURIComponent(orgKey)}` : '/api/state';
  return await apiFetch(url);
}

/**
 * Sync state to backend database.
 * POST /api/state
 */
export async function postState(payload) {
  return await apiFetch('/api/state', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Ingest biometric attendance records.
 * POST /api/ingest
 */
export async function postIngest(payload) {
  return await apiFetch('/api/ingest', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Reset a user's password (administrative action).
 * POST /api/users/reset-password
 */
export async function resetUserPassword(payload) {
  return await apiFetch('/api/users/reset-password', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Reconcile pending biometric punches into attendance_monthly (Step 5.3).
 * POST /api/biometrics/reconcile
 */
export async function reconcileBiometrics(payload = {}) {
  return await apiFetch('/api/biometrics/reconcile', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Upload raw eSSL/BioMax .DAT biometric punch ledger (Step 5.1).
 * POST /api/biometrics/import-dat
 */
export async function importBiometricDat(payload = {}) {
  return await apiFetch('/api/biometrics/import-dat', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Fetch registered biometric devices for organization (Step 5.2).
 * GET /api/biometrics/devices
 */
export async function fetchBiometricDevices(orgKey) {
  const url = orgKey ? `/api/biometrics/devices?orgKey=${encodeURIComponent(orgKey)}` : '/api/biometrics/devices';
  return await apiFetch(url);
}

/**
 * Register a new physical or simulated biometric terminal (Step 5.2).
 * POST /api/biometrics/devices
 */
export async function registerBiometricDevice(deviceData) {
  return await apiFetch('/api/biometrics/devices', {
    method: 'POST',
    body: JSON.stringify(deviceData)
  });
}

/**
 * Update a biometric terminal's configuration or operational status (Step 5.2).
 * PUT /api/biometrics/devices
 */
export async function updateBiometricDevice(deviceData) {
  return await apiFetch('/api/biometrics/devices', {
    method: 'PUT',
    body: JSON.stringify(deviceData)
  });
}

/**
 * Delete a biometric terminal from the organization registry.
 * DELETE /api/biometrics/devices
 */
export async function deleteBiometricDevice(deviceId, orgKey = 'yashhonda') {
  return await apiFetch(`/api/biometrics/devices?deviceId=${encodeURIComponent(deviceId)}&orgKey=${encodeURIComponent(orgKey)}`, {
    method: 'DELETE'
  });
}

/**
 * Push automated biometric punch records directly to backend server (Step 5.4).
 * POST /api/biometrics/push
 */
export async function pushBiometricPunch(payload) {
  return await apiFetch('/api/biometrics/push', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Simulate punch events for development / local verification (Step 5.3).
 * POST /api/biometrics/simulate-punch
 */
export async function simulatePunch(payload) {
  return await apiFetch('/api/biometrics/simulate-punch', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Fetch employee records directly from PostgreSQL org_employees registry.
 * GET /api/employees
 */
export async function fetchEmployees(orgKey = 'yashhonda') {
  const url = orgKey ? `/api/employees?orgKey=${encodeURIComponent(orgKey)}` : '/api/employees';
  return await apiFetch(url);
}

/**
 * Create a new employee record and persist directly to PostgreSQL org_employees & provisioned_users.
 * POST /api/employees
 */
export async function createEmployee(payload) {
  return await apiFetch('/api/employees', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Update an employee's master details, branch, designation, shift, salary, or status in PostgreSQL.
 * PUT /api/employees
 */
export async function updateEmployee(payload) {
  return await apiFetch('/api/employees', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
}

/**
 * Delete an employee from PostgreSQL org_employees & provisioned_users registry.
 * DELETE /api/employees
 */
export async function deleteEmployee(empKey, orgKey = 'yashhonda') {
  return await apiFetch(`/api/employees?empKey=${encodeURIComponent(empKey)}&orgKey=${encodeURIComponent(orgKey)}`, {
    method: 'DELETE'
  });
}
