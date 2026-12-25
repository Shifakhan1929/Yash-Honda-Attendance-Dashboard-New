// Centralized Client-side API Service Client with RFC 7519 JWT Authentication

export const AUTH_TOKEN_KEY = 'yashAttSuite.authToken';

let inMemoryAuthToken = null;

/**
 * Retrieve the current authentication JWT token from memory or localStorage (with sessionStorage fallback).
 */
export function getAuthToken() {
  if (inMemoryAuthToken) return inMemoryAuthToken;
  try {
    if (typeof window !== 'undefined') {
      const stored = window.localStorage?.getItem(AUTH_TOKEN_KEY) || window.sessionStorage?.getItem(AUTH_TOKEN_KEY);
      if (stored) {
        inMemoryAuthToken = stored;
        return stored;
      }
    }
  } catch (e) {
    console.warn('[apiClient] Failed to read auth token from storage:', e);
  }
  return null;
}

/**
 * Store the JWT authentication token in memory and localStorage (persists across browser restarts for 30d).
 * Pass null or empty string to clear the token.
 */
export function setAuthToken(token) {
  inMemoryAuthToken = token || null;
  try {
    if (typeof window !== 'undefined') {
      if (token) {
        window.localStorage?.setItem(AUTH_TOKEN_KEY, token);
      } else {
        window.localStorage?.removeItem(AUTH_TOKEN_KEY);
        window.sessionStorage?.removeItem(AUTH_TOKEN_KEY);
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
 * - Enforces request timeout via AbortController (default 25s)
 * - Automatically dispatches 401 unauthorized session expiration
 * - Standardizes 403/404/409/429/5xx, offline, and timeout errors without leaking internals
 */
export async function apiFetch(endpoint, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (typeof navigator !== 'undefined' && navigator.onLine === false && method !== 'GET') {
    const msg = 'No internet connection. Please check your network and try again.';
    return {
      ok: false,
      success: false,
      offline: true,
      code: 'OFFLINE',
      error: msg,
      message: msg
    };
  }

  const token = getAuthToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 25000;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const fetchOpts = {
      ...options,
      headers,
      signal: options.signal || (controller ? controller.signal : undefined)
    };
    delete fetchOpts.timeoutMs;

    const res = await fetch(endpoint, fetchOpts);
    if (timer) clearTimeout(timer);

    // 401 Unauthorized -> Token expired, missing, or invalid
    if (res.status === 401) {
      const errData = await res.json().catch(() => ({}));
      notifyUnauthorized();
      const msg = errData.message || errData.error || 'Your session has expired. Please sign in again.';
      return {
        ok: false,
        success: false,
        status: 401,
        unauthorized: true,
        code: errData.code || 'SESSION_EXPIRED',
        error: msg,
        message: msg
      };
    }

    // 403 Forbidden -> Role restriction or mustChangePassword lock
    if (res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      const msg = errData.message || errData.error || 'Access denied: You do not have permission for this action.';
      return {
        ok: false,
        success: false,
        status: 403,
        forbidden: true,
        mustChangePassword: Boolean(errData.mustChangePassword),
        code: errData.code || (errData.mustChangePassword ? 'PASSWORD_CHANGE_REQUIRED' : 'FORBIDDEN'),
        error: msg,
        message: msg
      };
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      let fallback = `Request failed (${res.status}). Please try again.`;
      if (res.status === 404) fallback = 'Record not found. It may have been removed by another administrator.';
      else if (res.status === 409) fallback = 'This record already exists or conflicts with an existing entry.';
      else if (res.status === 429) fallback = 'Too many requests. Please wait a moment and try again.';
      else if (res.status >= 500) fallback = 'Server or database is temporarily unavailable. Please try again.';

      const msg = data.message || data.error || fallback;
      return {
        ...data,
        ok: false,
        success: false,
        status: res.status,
        code: data.code || (res.status >= 500 ? 'SERVER_ERROR' : 'REQUEST_FAILED'),
        error: msg,
        message: msg
      };
    }

    return data;
  } catch (err) {
    if (timer) clearTimeout(timer);
    if (method === 'GET' && !options._retried && !(typeof navigator !== 'undefined' && navigator.onLine === false)) {
      await new Promise(r => setTimeout(r, 300));
      return apiFetch(endpoint, { ...options, _retried: true });
    }
    if (err && err.name === 'AbortError') {
      const msg = 'Request timed out. The server took too long to respond—please try again.';
      return {
        ok: false,
        success: false,
        timeout: true,
        code: 'REQUEST_TIMEOUT',
        error: msg,
        message: msg
      };
    }
    console.warn(`[apiClient] Network error on ${endpoint}:`, err);
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const msg = isOffline
      ? 'No internet connection. Please check your network and try again.'
      : 'Unable to reach the backend server. Please verify connectivity and try again.';
    return {
      ok: false,
      success: false,
      offline: isOffline,
      networkError: true,
      code: isOffline ? 'OFFLINE' : 'NETWORK_ERROR',
      error: msg,
      message: msg
    };
  }
}

/**
 * Authenticate with backend using phone number and password.
 * POST /api/auth/login
 */
export async function login(phone, password, mfaCode) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      success: false,
      offline: true,
      code: 'OFFLINE',
      error: 'No internet connection. Please check your network and try again.'
    };
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 20000) : null;
  try {
    const payload = { phone, password };
    if (mfaCode) payload.mfaCode = String(mfaCode).trim();
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    });
    if (timer) clearTimeout(timer);

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const msg = data.message || data.error || 'Authentication failed. Please check phone number and password.';
      return {
        ok: false,
        success: false,
        status: res.status,
        code: data.code || (res.status === 429 ? 'RATE_LIMITED' : 'AUTH_FAILED'),
        mfaRequired: Boolean(data.mfaRequired),
        error: msg,
        message: msg
      };
    }

    if (data.token) {
      setAuthToken(data.token);
    }

    return data;
  } catch (err) {
    if (timer) clearTimeout(timer);
    console.warn('[apiClient] Login error:', err);
    const isTimeout = err && err.name === 'AbortError';
    const msg = isTimeout
      ? 'Login request timed out. Please try again.'
      : 'Unable to connect to authentication server. Please try again.';
    return {
      ok: false,
      success: false,
      timeout: isTimeout,
      code: isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR',
      error: msg,
      message: msg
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
 * Hydrate state from backend database.
 * GET /api/state or /api/state?org=...
 */
export async function fetchState(orgKey) {
  const url = orgKey
    ? `/api/state?org=${encodeURIComponent(orgKey)}&orgKey=${encodeURIComponent(orgKey)}`
    : '/api/state';
  return await apiFetch(url);
}

/**
 * Fetch the lightweight realtime revision stamp.
 * GET /api/realtime/version
 *
 * Returns { ok, rev } where `rev` changes whenever any table the dashboard renders
 * changed. Used as the safety-net poll when the WebSocket is unavailable.
 */
export async function fetchRealtimeVersion(orgKey = 'yashhonda') {
  const url = orgKey
    ? `/api/realtime/version?orgKey=${encodeURIComponent(orgKey)}`
    : '/api/realtime/version';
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

export async function fetchProvisionedUsersList(orgKey = 'yashhonda') {
  return await apiFetch(`/api/employees?orgKey=${encodeURIComponent(orgKey)}`);
}

export async function fetchDefinedDeptsAndDesigs(orgKey = 'yashhonda') {
  return await apiFetch(`/api/departments?orgKey=${encodeURIComponent(orgKey)}`);
}

export async function createDefinedDeptOrDesig(payload) {
  return await apiFetch('/api/departments', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function renameDefinedDeptOrDesig(payload) {
  return await apiFetch('/api/departments', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
}

export async function deleteDefinedDeptOrDesig({ orgKey = 'yashhonda', type, name }) {
  return await apiFetch(
    `/api/departments?orgKey=${encodeURIComponent(orgKey)}&type=${encodeURIComponent(type)}&name=${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  );
}

export async function factoryResetAllData(confirmText) {
  return await apiFetch('/api/super-admin', {
    method: 'POST',
    body: JSON.stringify({ action: 'factory_reset', confirmText })
  });
}

export async function deleteSuperAdminSettings() {
  return await apiFetch('/api/super-admin', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete_settings' })
  });
}

export async function editSuperAdminOwner(payload) {
  return await apiFetch('/api/super-admin', {
    method: 'POST',
    body: JSON.stringify({ action: 'edit_owner', ...payload })
  });
}

export async function createSuperAdminOrganization(payload) {
  return await apiFetch('/api/super-admin', {
    method: 'POST',
    body: JSON.stringify({ action: 'create_organization', ...payload })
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

export async function fetchDatImportBatches(orgKey = 'yashhonda') {
  return await apiFetch(`/api/biometrics/import-dat?orgKey=${encodeURIComponent(orgKey)}`);
}

export async function deleteDatImportBatch(batchId, orgKey = 'yashhonda') {
  return await apiFetch(`/api/biometrics/import-dat?batchId=${encodeURIComponent(batchId)}&orgKey=${encodeURIComponent(orgKey)}`, {
    method: 'DELETE'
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

/**
 * Fetch organization shifts.
 * GET /api/shifts
 */
export async function fetchShifts(orgKey = 'yashhonda') {
  const url = orgKey ? `/api/shifts?orgKey=${encodeURIComponent(orgKey)}` : '/api/shifts';
  return await apiFetch(url);
}

/**
 * Create a new shift in organization.
 * POST /api/shifts
 */
export async function createShift(shiftData) {
  return await apiFetch('/api/shifts', {
    method: 'POST',
    body: JSON.stringify(shiftData)
  });
}

/**
 * Update an existing shift.
 * PUT /api/shifts
 */
export async function updateShift(shiftData) {
  return await apiFetch('/api/shifts', {
    method: 'PUT',
    body: JSON.stringify(shiftData)
  });
}

/**
 * Delete a shift from organization registry.
 * DELETE /api/shifts
 */
export async function deleteShift(shiftId, orgKey = 'yashhonda') {
  return await apiFetch(`/api/shifts?shiftId=${encodeURIComponent(shiftId)}&orgKey=${encodeURIComponent(orgKey)}`, {
    method: 'DELETE',
    body: JSON.stringify({ shiftId, orgKey })
  });
}

/**
 * Assign a shift to employee(s).
 * POST /api/shifts/assign
 */
export async function assignShift(payload) {
  return await apiFetch('/api/shifts/assign', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Save a date-specific shift schedule override.
 * POST /api/shifts/schedule
 */
export async function saveShiftSchedule(payload) {
  return await apiFetch('/api/shifts/schedule', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Delete a date-specific shift schedule override.
 * DELETE /api/shifts/schedule
 */
export async function deleteShiftSchedule(payload) {
  return await apiFetch('/api/shifts/schedule', {
    method: 'DELETE',
    body: JSON.stringify(payload)
  });
}

/**
 * Fetch branches with live employee counts.
 * GET /api/branches
 */
export async function fetchBranches(orgKey = 'yashhonda') {
  return await apiFetch(`/api/branches?orgKey=${encodeURIComponent(orgKey)}`);
}

/**
 * Create a new branch.
 * POST /api/branches
 */
export async function createBranch(payload) {
  return await apiFetch('/api/branches', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Rename an existing branch.
 * PUT /api/branches
 */
export async function renameBranch(payload) {
  return await apiFetch('/api/branches', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
}

/**
 * Safe-delete an empty branch.
 * DELETE /api/branches
 */
export async function deleteBranch(name, orgKey = 'yashhonda') {
  return await apiFetch(`/api/branches?name=${encodeURIComponent(name)}&orgKey=${encodeURIComponent(orgKey)}`, {
    method: 'DELETE',
    body: JSON.stringify({ name, orgKey })
  });
}

/**
 * Fetch device status notes.
 * GET /api/biometrics/notes
 */
export async function fetchDeviceNotes(orgKey = 'yashhonda') {
  return await apiFetch(`/api/biometrics/notes?orgKey=${encodeURIComponent(orgKey)}`);
}

/**
 * Create a device status note.
 * POST /api/biometrics/notes
 */
export async function createDeviceNote(payload) {
  return await apiFetch('/api/biometrics/notes', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Update a device status note.
 * PUT /api/biometrics/notes
 */
export async function updateDeviceNote(payload) {
  return await apiFetch('/api/biometrics/notes', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
}

/**
 * Delete a device status note.
 * DELETE /api/biometrics/notes
 */
export async function deleteDeviceNote(id, orgKey = 'yashhonda') {
  return await apiFetch(`/api/biometrics/notes?id=${encodeURIComponent(id)}&orgKey=${encodeURIComponent(orgKey)}`, {
    method: 'DELETE',
    body: JSON.stringify({ id, orgKey })
  });
}

/**
 * Fetch public holidays & exception days.
 * GET /api/holidays
 */
export async function fetchHolidays(orgKey = 'yashhonda', params = {}) {
  const qs = new URLSearchParams();
  if (orgKey) qs.set('orgKey', orgKey);
  if (params.year) qs.set('year', params.year);
  if (params.branch) qs.set('branch', params.branch);
  if (params.date) qs.set('date', params.date);
  return await apiFetch(`/api/holidays?${qs.toString()}`);
}

/**
 * Create a public holiday or exception day.
 * POST /api/holidays
 */
export async function createHolidayOrException(payload) {
  return await apiFetch('/api/holidays', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Update a public holiday or exception day.
 * PUT /api/holidays
 */
export async function updateHolidayOrException(payload) {
  return await apiFetch('/api/holidays', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
}

/**
 * Delete a public holiday or exception day.
 * DELETE /api/holidays
 */
export async function deleteHolidayOrException(id, kind = 'holiday', orgKey = 'yashhonda') {
  return await apiFetch(`/api/holidays?id=${encodeURIComponent(id)}&kind=${encodeURIComponent(kind)}&orgKey=${encodeURIComponent(orgKey)}`, {
    method: 'DELETE',
    body: JSON.stringify({ id, kind, orgKey })
  });
}

/**
 * Fetch users grouped into Admin, HR, and Employee groups.
 * GET /api/users/groups
 */
export async function fetchUserGroups(orgKey = 'yashhonda') {
  return await apiFetch(`/api/users/groups?orgKey=${encodeURIComponent(orgKey)}`);
}

/**
 * Change a user's group (admin | hr | employee).
 * PUT /api/users/groups
 */
export async function updateUserGroup(payload) {
  return await apiFetch('/api/users/groups', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
}

/**
 * Create a new Admin user with full Admin powers.
 * POST /api/users/groups
 */
export async function createAdminUser(payload) {
  return await apiFetch('/api/users/groups', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function createUserGroup(payload) {
  return await apiFetch('/api/users/groups', {
    method: 'POST',
    body: JSON.stringify({ ...payload, action: 'create_group' })
  });
}

/**
 * Fetch org-scoped RBAC matrix & manager scopes from PostgreSQL.
 * GET /api/rbac
 */
export async function fetchRbacConfig(orgKey = 'yashhonda') {
  return await apiFetch(`/api/rbac?orgKey=${encodeURIComponent(orgKey)}`);
}

/**
 * Persist org-scoped RBAC matrix & manager scopes to PostgreSQL.
 * PUT /api/rbac
 */
export async function updateRbacConfig(payload) {
  return await apiFetch('/api/rbac', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
}

/**
 * Fetch Platform Super Admin overview (SUPER_ADMIN only).
 * GET /api/super-admin
 */
export async function fetchSuperAdminOverview() {
  return await apiFetch('/api/super-admin');
}

/**
 * Toggle Super Admin TOTP MFA.
 * POST /api/super-admin
 */
export async function toggleSuperAdminMfa(enable) {
  return await apiFetch('/api/super-admin', {
    method: 'POST',
    body: JSON.stringify({ action: 'toggle_mfa', enable })
  });
}

/**
 * Fetch organization leave requests.
 * GET /api/leaves
 */
export async function fetchLeaves(orgKey = 'yashhonda', empKey = null, status = null) {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  if (empKey) params.set('empKey', empKey);
  if (status && status !== 'ALL') params.set('status', status);
  const qs = params.toString();
  return await apiFetch(`/api/leaves${qs ? `?${qs}` : ''}`);
}

/**
 * Create a new leave request.
 * POST /api/leaves
 */
export async function createLeaveRequest(leaveData) {
  return await apiFetch('/api/leaves', {
    method: 'POST',
    body: JSON.stringify(leaveData)
  });
}

/**
 * Approve or Reject a leave request.
 * POST /api/leaves/action
 */
export async function actionLeaveRequest(actionData) {
  return await apiFetch('/api/leaves/action', {
    method: 'POST',
    body: JSON.stringify(actionData)
  });
}

/**
 * Fetch organization punch regularization requests.
 * GET /api/regularizations
 */
export async function fetchRegularizations(orgKey = 'yashhonda', empKey = null, status = null) {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  if (empKey) params.set('empKey', empKey);
  if (status && status !== 'ALL') params.set('status', status);
  const qs = params.toString();
  return await apiFetch(`/api/regularizations${qs ? `?${qs}` : ''}`);
}

/**
 * Create a new punch regularization request.
 * POST /api/regularizations
 */
export async function createRegularizationRequest(regData) {
  return await apiFetch('/api/regularizations', {
    method: 'POST',
    body: JSON.stringify(regData)
  });
}

/**
 * Approve or Reject a punch regularization request.
 * POST /api/regularizations/action
 */
export async function actionRegularizationRequest(actionData) {
  return await apiFetch('/api/regularizations/action', {
    method: 'POST',
    body: JSON.stringify(actionData)
  });
}

/**
 * Fetch organization attendance rules.
 * GET /api/rules
 */
export async function fetchAttendanceRules(orgKey = 'yashhonda') {
  const qs = orgKey ? `?orgKey=${encodeURIComponent(orgKey)}` : '';
  return await apiFetch(`/api/rules${qs}`);
}

/**
 * Persist organization attendance rules.
 * PUT /api/rules
 */
export async function updateAttendanceRules(rulesData) {
  return await apiFetch('/api/rules', {
    method: 'PUT',
    body: JSON.stringify(rulesData)
  });
}

/**
 * Queue BioMax ADMS Historical Sync commands (USERINFO + ATTLOG range).
 * POST /api/biometrics/adms-sync
 */
export async function triggerAdmsHistoricalSync(payload = {}) {
  return await apiFetch('/api/biometrics/adms-sync', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

/**
 * Fetch queued / executed BioMax ADMS commands.
 * GET /api/biometrics/adms-sync
 */
export async function fetchAdmsCommandHistory(orgKey = 'yashhonda', deviceSn = '') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  if (deviceSn) params.set('deviceSn', deviceSn);
  return await apiFetch(`/api/biometrics/adms-sync?${params.toString()}`);
}

export async function fetchAdmsStagingUsers(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  params.set('action', 'staging');
  if (orgKey) params.set('orgKey', orgKey);
  return await apiFetch(`/api/biometrics/adms-sync?${params.toString()}`);
}

export async function confirmAdmsSelectedSync(payload = {}) {
  return await apiFetch('/api/biometrics/adms-sync', {
    method: 'POST',
    body: JSON.stringify({ action: 'confirm_selected', ...payload })
  });
}

export async function cancelAdmsStaging(orgKey = 'yashhonda') {
  return await apiFetch('/api/biometrics/adms-sync', {
    method: 'POST',
    body: JSON.stringify({ action: 'cancel_staging', orgKey })
  });
}

export async function updateAdmsIgnoredPins({ orgKey = 'yashhonda', action = 'ignore_pins', pins = [] } = {}) {
  return await apiFetch('/api/biometrics/adms-sync', {
    method: 'POST',
    body: JSON.stringify({ action, orgKey, pins })
  });
}

/**
 * Download Smart Employee Master Excel Template (.xlsx) pre-filled with existing employees.
 * GET /api/employees/bulk-template
 */
export async function downloadEmployeeBulkTemplate(orgKey = 'yashhonda') {
  const token = getAuthToken();
  const headers = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`/api/employees/bulk-template?orgKey=${encodeURIComponent(orgKey)}`, {
    method: 'GET',
    headers
  });

  if (res.status === 401) {
    notifyUnauthorized();
    throw new Error('Your session has expired. Please sign in again.');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || err.message || 'Failed to download master template.');
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Employee_Master_Template.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
  return { ok: true };
}

/**
 * Parse and validate an uploaded Employee Master .xlsx file before importing.
 * POST /api/employees/bulk-preview
 */
export async function previewEmployeeBulkUpload({ orgKey = 'yashhonda', fileBase64, fileName }) {
  return await apiFetch('/api/employees/bulk-preview', {
    method: 'POST',
    timeoutMs: 60000,
    body: JSON.stringify({ orgKey, fileBase64, fileName })
  });
}

/**
 * Commit validated Employee Master rows to PostgreSQL.
 * POST /api/employees/bulk-upload
 */
export async function confirmEmployeeBulkUpload({ orgKey = 'yashhonda', fileBase64, rows }) {
  return await apiFetch('/api/employees/bulk-upload', {
    method: 'POST',
    timeoutMs: 60000,
    body: JSON.stringify({ orgKey, fileBase64, rows })
  });
}

export async function fetchEmployeeDirectory(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  params.set('directory', '1');
  return await apiFetch(`/api/employees?${params.toString()}`);
}

// --- PWA Web Push Notification Helpers ---

export async function fetchVapidPublicKey(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  return await apiFetch(`/api/pwa/vapid?${params.toString()}`);
}

export async function fetchPwaSubscribers({ orgKey = 'yashhonda', scope = 'own' } = {}) {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  if (scope) params.set('scope', scope);
  return await apiFetch(`/api/pwa/subscribe?${params.toString()}`);
}

export async function subscribePwaDevice({ orgKey = 'yashhonda', subscription, skipSundays = false }) {
  return await apiFetch('/api/pwa/subscribe', {
    method: 'POST',
    body: JSON.stringify({ orgKey, subscription, skipSundays: Boolean(skipSundays) })
  });
}

export async function unsubscribePwaDevice({ orgKey = 'yashhonda', endpoint = '', subKey = '' }) {
  return await apiFetch('/api/pwa/subscribe', {
    method: 'DELETE',
    body: JSON.stringify({ orgKey, endpoint, subKey })
  });
}

export async function sendPwaNotification(payload = {}) {
  return await apiFetch('/api/pwa/send', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function fetchPwaVersion() {
  return await apiFetch('/api/pwa/version');
}

export async function pushPwaAppUpdate({ orgKey = 'yashhonda', version, notifyPush = false } = {}) {
  return await apiFetch('/api/pwa/version', {
    method: 'POST',
    body: JSON.stringify({ orgKey, version, notifyPush: Boolean(notifyPush) })
  });
}

export async function fetchNotificationCentre(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  return await apiFetch(`/api/pwa/notifications?${params.toString()}`);
}

export async function saveNotificationCentre({ orgKey = 'yashhonda', criteria, adminAlerts, schedule }) {
  return await apiFetch('/api/pwa/notifications', {
    method: 'PUT',
    body: JSON.stringify({ orgKey, criteria, adminAlerts, schedule })
  });
}

export async function triggerNotificationCriterion({ orgKey = 'yashhonda', criterion, dateIso = null }) {
  return await apiFetch('/api/pwa/notifications', {
    method: 'POST',
    body: JSON.stringify({ orgKey, action: 'send_criterion', criterion, dateIso })
  });
}

// --- Render Baileys WhatsApp Bridge Helpers ---

export async function fetchWhatsAppStatus(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  return await apiFetch(`/api/whatsapp/status?${params.toString()}`);
}

export async function fetchWhatsAppQr(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  return await apiFetch(`/api/whatsapp/qr?${params.toString()}`, { timeoutMs: 25000 });
}

export async function controlWhatsAppSession({ orgKey = 'yashhonda', action = 'start' }) {
  return await apiFetch('/api/whatsapp/qr', {
    method: 'POST',
    body: JSON.stringify({ orgKey, action })
  });
}

export async function saveWhatsAppConfig({
  orgKey = 'yashhonda',
  criteria,
  adminAlerts,
  schedule,
  triggers,
  dailyLimit,
  monthlyLimit,
  scheduleEnabled,
  scheduleTimeIst
}) {
  return await apiFetch('/api/whatsapp/config', {
    method: 'PUT',
    body: JSON.stringify({
      orgKey,
      criteria,
      adminAlerts,
      schedule,
      triggers,
      dailyLimit,
      monthlyLimit,
      scheduleEnabled,
      scheduleTimeIst
    })
  });
}

export async function fetchWhatsAppPreference(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  return await apiFetch(`/api/whatsapp/preference?${params.toString()}`);
}

export async function updateWhatsAppPreference({ orgKey = 'yashhonda', enabled }) {
  return await apiFetch('/api/whatsapp/preference', {
    method: 'PUT',
    body: JSON.stringify({ orgKey, enabled: Boolean(enabled) })
  });
}

export async function fetchWhatsAppSubscribers(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  params.set('scope', 'org');
  return await apiFetch(`/api/whatsapp/preference?${params.toString()}`);
}

export async function sendWhatsAppDispatch(payload = {}) {
  return await apiFetch('/api/whatsapp/send', {
    method: 'POST',
    timeoutMs: 30000,
    body: JSON.stringify(payload)
  });
}

export async function clearWhatsAppLogs(orgKey = 'yashhonda') {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  return await apiFetch(`/api/whatsapp/logs?${params.toString()}`, {
    method: 'DELETE'
  });
}

// --- Employee Portal Notification History Helpers ---

export async function fetchEmployeeNotifications({ orgKey = 'yashhonda', empKey = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  if (empKey) params.set('empKey', empKey);
  if (limit) params.set('limit', String(limit));
  return await apiFetch(`/api/employee/notifications?${params.toString()}`);
}

export async function markEmployeeNotificationsRead({ orgKey = 'yashhonda', empKey = '' } = {}) {
  return await apiFetch('/api/employee/notifications', {
    method: 'POST',
    body: JSON.stringify({ orgKey, empKey: empKey || undefined, action: 'mark_read' })
  });
}

// --- Master Biometric Punch In / Out History Helper ---

export async function fetchBiometricHistory({
  orgKey = 'yashhonda',
  mode = 'daily',
  startDate = '',
  endDate = '',
  branch = 'ALL',
  dept = 'ALL',
  deviceSn = 'ALL',
  empKey = 'ALL',
  punchRole = 'all',
  search = '',
  page = 1,
  limit = 50,
  exportAll = false
} = {}) {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  if (mode) params.set('mode', mode);
  if (startDate) params.set('startDate', startDate);
  if (endDate) params.set('endDate', endDate);
  if (branch && branch !== 'ALL') params.set('branch', branch);
  if (dept && dept !== 'ALL') params.set('dept', dept);
  if (deviceSn && deviceSn !== 'ALL') params.set('deviceSn', deviceSn);
  if (empKey && empKey !== 'ALL') params.set('empKey', empKey);
  if (punchRole && punchRole !== 'all') params.set('punchRole', punchRole);
  if (search) params.set('search', search);
  params.set('page', String(page));
  params.set('limit', String(limit));
  if (exportAll) params.set('export', '1');
  return await apiFetch(`/api/biometrics/history?${params.toString()}`);
}

export async function fetchMusterAuditLogs({ orgKey = 'yashhonda', limit = 250 } = {}) {
  const params = new URLSearchParams();
  if (orgKey) params.set('orgKey', orgKey);
  params.set('scope', 'muster');
  params.set('limit', String(limit));
  return await apiFetch(`/api/audit-logs?${params.toString()}`);
}

// --- Geofenced Login & Logout Helpers ---

export async function fetchGeofenceConfig(orgKey = 'yashhonda') {
  return await apiFetch(`/api/geofence?orgKey=${encodeURIComponent(orgKey)}`);
}

export async function saveGeofenceConfig({ orgKey = 'yashhonda', locations = [], allowedUsers = [] } = {}) {
  return await apiFetch('/api/geofence', {
    method: 'PUT',
    body: JSON.stringify({ orgKey, locations, allowedUsers })
  });
}

export async function fetchMyGeofenceAccess(orgKey = 'yashhonda') {
  return await apiFetch(`/api/geofence/me?orgKey=${encodeURIComponent(orgKey)}`);
}

export async function submitGeofencePunch({ orgKey = 'yashhonda', action = 'login', lat, lng, accuracy = null } = {}) {
  return await apiFetch('/api/geofence/punch', {
    method: 'POST',
    body: JSON.stringify({ orgKey, action, lat, lng, accuracy })
  });
}


