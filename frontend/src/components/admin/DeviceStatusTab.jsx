import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../lib/queryClient';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import YesNoPill from '../common/YesNoPill';
import {
  fetchBiometricDevices,
  registerBiometricDevice,
  updateBiometricDevice,
  deleteBiometricDevice,
  triggerAdmsHistoricalSync,
  fetchAdmsCommandHistory,
  fetchAdmsStagingUsers,
  confirmAdmsSelectedSync,
  cancelAdmsStaging,
  updateAdmsIgnoredPins
} from '../../api/apiClient';
import DeviceNotesSection from './DeviceNotesSection';
import HalfScreenNotepadDrawer from './HalfScreenNotepadDrawer';
import { getIstCurrentDate } from '../../utils/dateHelpers';
import { evaluateSyncSearch, formatPastedSyncQuery } from '../../utils/machineSyncSearch';
import ModalPortal from '../common/ModalPortal';

export default function DeviceStatusTab() {
  const { currentOrgKey, orgBranches, reloadFromCloud } = useOrgStore();
  const { currentUser, isSovereign, hasRbacPermission } = useAuth();
  const { toast } = useModal();

  const [isAddNoteOpen, setIsAddNoteOpen] = useState(false);
  const [isSyncingAdms, setIsSyncingAdms] = useState(false);
  const [syncingDeviceSn, setSyncingDeviceSn] = useState('');
  const [syncTargetDevice, setSyncTargetDevice] = useState(null);
  const [syncBanner, setSyncBanner] = useState(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [isFetchingStaging, setIsFetchingStaging] = useState(false);
  const [stagingUsers, setStagingUsers] = useState([]);
  const [selectedPins, setSelectedPins] = useState([]);
  const [stagingSearch, setStagingSearch] = useState('');
  const [stagingFilterTab, setStagingFilterTab] = useState('all'); // 'all' | 'new' | 'existing' | 'selected' | 'ignored'
  const [activeWindowDays, setActiveWindowDays] = useState(30); // 7 | 15 | 30 | 60 | 0 (All)
  const [isUpdatingIgnore, setIsUpdatingIgnore] = useState(false);
  const [isConfirmingSync, setIsConfirmingSync] = useState(false);
  const devicesCacheKey = `yashhonda_devices_cache_${currentOrgKey || 'yashhonda'}`;
  const [devices, setDevices] = useState(() => {
    try {
      const raw = sessionStorage.getItem(`yashhonda_devices_cache_${currentOrgKey || 'yashhonda'}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [isLoading, setIsLoading] = useState(() => {
    try {
      const raw = sessionStorage.getItem(`yashhonda_devices_cache_${currentOrgKey || 'yashhonda'}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return !(Array.isArray(parsed) && parsed.length > 0);
    } catch {
      return true;
    }
  });
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'ONLINE' | 'OFFLINE'
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const defaultBranch = (orgBranches && orgBranches.length > 0) ? orgBranches[0] : '';

  // Form state for Add Machine
  const [form, setForm] = useState({
    deviceName: '',
    serialNumber: '',
    locationName: defaultBranch,
    deviceType: 'biomax',
    ipAddress: ''
  });

  useEffect(() => {
    if (!orgBranches || orgBranches.length === 0) return;
    setForm(prev => (prev.locationName && orgBranches.includes(prev.locationName))
      ? prev
      : { ...prev, locationName: orgBranches[0] });
  }, [orgBranches, isAddModalOpen]);

  // Edit Machine state
  const [editingDevice, setEditingDevice] = useState(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isEditSubmitting, setIsEditSubmitting] = useState(false);
  const [editError, setEditError] = useState('');
  const [editForm, setEditForm] = useState({
    deviceName: '',
    locationName: defaultBranch,
    ipAddress: '',
    status: 'active',
    deviceType: 'biomax'
  });

  // Per-machine quick notes saved locally per organization
  const notesStorageKey = `yashhonda_device_row_notes_${currentOrgKey || 'yashhonda'}`;
  const [rowNotes, setRowNotes] = useState(() => {
    try {
      const raw = localStorage.getItem(`yashhonda_device_row_notes_${currentOrgKey || 'yashhonda'}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [activeNoteDevice, setActiveNoteDevice] = useState(null);
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem(notesStorageKey);
      setRowNotes(raw ? JSON.parse(raw) : {});
    } catch {
      setRowNotes({});
    }
    setActiveNoteDevice(null);
    setNoteDraft('');
  }, [notesStorageKey]);

  const loadStagingUsersSnapshot = async () => {
    const res = await fetchAdmsStagingUsers(currentOrgKey || 'yashhonda').catch(() => null);
    if (res && res.ok) {
      const users = res.users || [];
      setStagingUsers(users);
      setSelectedPins((prev) => {
        if (prev.length > 0) return prev;
        return users.filter((u) => u.alreadyExists).map((u) => String(u.pin));
      });
      return res;
    }
    return null;
  };

  const handleTriggerAdmsSync = async (device = null) => {
    const targetSn = String(device?.serialNumber || '').trim();
    const targetLabel = device?.displayName || device?.locationName || targetSn || 'biometric machine';
    setIsSyncingAdms(true);
    setSyncingDeviceSn(targetSn);
    setSyncTargetDevice(device || null);
    setStagingUsers([]);
    setSelectedPins([]);
    setStagingSearch('');
    setStagingFilterTab('all');
    setActiveWindowDays(30);
    setSyncModalOpen(true);
    setIsFetchingStaging(true);
    setSyncBanner({
      phase: 'syncing',
      message: `Processing... Fetching registered users from ${targetLabel}...`
    });
    try {
      const res = await triggerAdmsHistoricalSync({
        orgKey: currentOrgKey || 'yashhonda',
        action: 'start_preview',
        ...(targetSn ? { serialNumber: targetSn } : {})
      });
      if (!res || !res.ok) {
        setSyncBanner(null);
        setIsFetchingStaging(false);
        setSyncModalOpen(false);
        toast(res?.error || `Failed to request users from ${targetLabel}.`, 'error');
        setIsSyncingAdms(false);
        setSyncingDeviceSn('');
        return;
      }

      // Poll staging users every 2.5s (up to 45s) until USERINFO arrives
      for (let attempt = 0; attempt < 18; attempt++) {
        await new Promise((r) => setTimeout(r, 2500));
        const st = await loadStagingUsersSnapshot();
        const cmds = st?.commands || [];
        const userinfoPending = cmds.some((c) => {
          const stLow = String(c.status || '').toLowerCase();
          return (stLow === 'pending' || stLow === 'sent') && String(c.command_text || '').includes('USERINFO');
        });
        if ((st?.users || []).length > 0 && !userinfoPending) {
          break;
        }
      }
      setIsFetchingStaging(false);
      setSyncBanner(null);
    } catch (err) {
      setSyncBanner(null);
      setIsFetchingStaging(false);
      setSyncModalOpen(false);
      toast(err.message || 'Failed to fetch machine users.', 'error');
    } finally {
      setIsSyncingAdms(false);
      setSyncingDeviceSn('');
    }
  };

  const handleCancelSyncModal = async () => {
    setSyncModalOpen(false);
    setIsFetchingStaging(false);
    setStagingUsers([]);
    setSelectedPins([]);
    setStagingSearch('');
    setStagingFilterTab('all');
    setSyncTargetDevice(null);
    setSyncBanner(null);
    await cancelAdmsStaging(currentOrgKey || 'yashhonda').catch(() => {});
  };

  const handleConfirmSelectedSync = async () => {
    if (selectedPins.length === 0) {
      toast('Please tick at least one employee to sync.', 'error');
      return;
    }
    setIsConfirmingSync(true);
    try {
      const istToday = getIstCurrentDate();
      const todayStr = `${istToday.year}-${String(istToday.monthIdx + 1).padStart(2, '0')}-${String(istToday.day).padStart(2, '0')}`;
      const targetSn = String(syncTargetDevice?.serialNumber || '').trim();
      const res = await confirmAdmsSelectedSync({
        orgKey: currentOrgKey || 'yashhonda',
        selectedPins,
        startTime: '2026-11-01 00:00:00',
        endTime: `${todayStr} 23:59:59`,
        ...(targetSn ? { serialNumber: targetSn } : {})
      });
      if (!res || !res.ok) {
        toast(res?.error || 'Failed to sync selected employees.', 'error');
        setIsConfirmingSync(false);
        return;
      }

      setSyncModalOpen(false);
      setIsConfirmingSync(false);
      setSyncBanner({
        phase: 'syncing',
        message: `Processing... Syncing attendance for ${selectedPins.length} selected employee(s)... Please wait.`
      });
      toast(`Syncing attendance for ${selectedPins.length} selected employee(s)...`, 'info');

      if (typeof reloadFromCloud === 'function') {
        await reloadFromCloud();
      }

      let completed = false;
      for (let attempt = 0; attempt < 15; attempt++) {
        await new Promise((r) => setTimeout(r, 3000));
        const hist = await fetchAdmsCommandHistory(currentOrgKey || 'yashhonda').catch(() => null);
        const cmds = hist?.commands || [];
        const hasPending = cmds.some((c) => {
          const stLow = String(c.status || '').toLowerCase();
          return stLow === 'pending' || stLow === 'sent';
        });
        if (cmds.length > 0 && !hasPending) {
          completed = true;
          break;
        }
      }

      if (typeof reloadFromCloud === 'function') {
        await reloadFromCloud();
      }
      if (typeof loadDevices === 'function') {
        await loadDevices();
      }

      if (completed) {
        setSyncBanner({
          phase: 'done',
          message: `Sync Complete! ${selectedPins.length} selected employee(s) & attendance updated on dashboard.`
        });
        toast('Sync Complete! Selected employees & attendance updated.', 'success');
      } else {
        setSyncBanner({
          phase: 'waiting',
          message: `Saved ${selectedPins.length} selected employee(s). Attendance will finish syncing as soon as the machine completes its push.`
        });
      }
    } catch (err) {
      setSyncBanner(null);
      setIsConfirmingSync(false);
      toast(err.message || 'Failed to sync selected employees.', 'error');
    }
  };

  const handleStartEditNote = (device) => {
    const key = device.deviceId || device.serialNumber;
    setActiveNoteDevice({
      key,
      name: device.deviceName || 'Biometric Terminal',
      serialNumber: device.serialNumber || '',
      locationName: device.locationName || ''
    });
    setNoteDraft(rowNotes[key] || '');
  };

  const handleSaveRowNote = (key) => {
    const trimmed = noteDraft.trim();
    const updated = { ...rowNotes };
    if (trimmed) {
      updated[key] = trimmed;
    } else {
      delete updated[key];
    }
    setRowNotes(updated);
    try {
      localStorage.setItem(notesStorageKey, JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors
    }
    setActiveNoteDevice(null);
    setNoteDraft('');
    toast(trimmed ? 'Note saved.' : 'Note cleared.', 'success');
  };

  const handleDeleteRowNote = (key) => {
    if (!rowNotes[key]) return;
    const updated = { ...rowNotes };
    delete updated[key];
    setRowNotes(updated);
    try {
      localStorage.setItem(notesStorageKey, JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors
    }
    if (activeNoteDevice?.key === key) {
      setActiveNoteDevice(null);
      setNoteDraft('');
    }
    toast('Note deleted.', 'success');
  };

  const queryClient = useQueryClient();
  const canManageDevices = isSovereign || (hasRbacPermission ? hasRbacPermission(currentUser?.role, 'masterBio_addEmployee') : true);

  const {
    data: queriedDevices,
    isLoading: queryLoading,
    error: queryErr,
    refetch: refetchDevices
  } = useQuery({
    queryKey: QUERY_KEYS.devices(currentOrgKey),
    queryFn: async () => {
      const res = await fetchBiometricDevices(currentOrgKey);
      const list = (res && Array.isArray(res.devices)) ? res.devices : [];
      try {
        sessionStorage.setItem(devicesCacheKey, JSON.stringify(list));
      } catch { }
      return list;
    },
    staleTime: 60 * 1000
  });

  useEffect(() => {
    if (Array.isArray(queriedDevices)) {
      setDevices(queriedDevices);
      setIsLoading(false);
      setError(null);
    } else if (queryErr) {
      setError(queryErr.message || 'Failed to fetch biometric device registry');
      setIsLoading(false);
    } else if (!queryLoading) {
      setIsLoading(false);
    }
  }, [queriedDevices, queryErr, queryLoading]);

  const loadDevices = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.devices(currentOrgKey) });
    return refetchDevices();
  }, [queryClient, currentOrgKey, refetchDevices]);

  // Online / Offline detection
  // A device is considered ONLINE if:
  // 1. status is 'active'
  // 2. lastHeartbeatAt exists
  const isDeviceOnline = (device) => {
    if (!device) return false;
    if (device.status !== 'active') return false;
    if (!device.lastHeartbeatAt) return false;
    return true;
  };

  // KPI Metrics
  const metrics = useMemo(() => {
    const total = devices.length;
    let onlineCount = 0;
    let offlineCount = 0;
    const locations = new Set();

    devices.forEach(d => {
      if (d.locationName) locations.add(d.locationName);
      if (isDeviceOnline(d)) {
        onlineCount++;
      } else {
        offlineCount++;
      }
    });

    return {
      total,
      onlineCount,
      offlineCount,
      locationCount: locations.size || 1
    };
  }, [devices]);

  // Filtered devices list
  const filteredDevices = useMemo(() => {
    return devices.filter(d => {
      const matchesSearch =
        !searchQuery.trim() ||
        (d.deviceName && d.deviceName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (d.serialNumber && d.serialNumber.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (d.locationName && d.locationName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (d.deviceId && d.deviceId.toLowerCase().includes(searchQuery.toLowerCase()));

      const online = isDeviceOnline(d);
      const matchesStatus =
        statusFilter === 'ALL' ||
        (statusFilter === 'ONLINE' && online) ||
        (statusFilter === 'OFFLINE' && !online);

      return matchesSearch && matchesStatus;
    });
  }, [devices, searchQuery, statusFilter]);

  // Handle Add Machine Submit
  const handleAddSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    const name = form.deviceName.trim();
    const sn = form.serialNumber.trim();
    const loc = form.locationName.trim() || defaultBranch;
    const type = form.deviceType.trim().toLowerCase();

    if (!name) {
      setFormError('Machine Name is required.');
      return;
    }
    if (!sn) {
      setFormError('Hardware Serial Number is required.');
      return;
    }
    if (!loc) {
      setFormError('Please select a defined Location / Branch first.');
      return;
    }

    // Check client-side duplicate serial number first
    const duplicate = devices.some(d => (d.serialNumber || '').toLowerCase() === sn.toLowerCase());
    if (duplicate) {
      setFormError(`A biometric terminal with Serial Number "${sn}" is already registered.`);
      return;
    }

    const cleanDeviceId = 'DEV-' + sn.toUpperCase().replace(/[^A-Z0-9_-]/g, '-').slice(0, 80);

    setIsSubmitting(true);
    try {
      const payload = {
        deviceId: cleanDeviceId,
        deviceName: name,
        serialNumber: sn,
        locationName: loc,
        deviceType: type,
        status: 'active',
        ipAddress: form.ipAddress.trim() || null,
        orgKey: currentOrgKey || 'yashhonda'
      };

      const result = await registerBiometricDevice(payload);
      if (result && (result.ok || result.device)) {
        toast(`Biometric machine "${name}" registered successfully.`, 'success');
        setIsAddModalOpen(false);
        setForm({
          deviceName: '',
          serialNumber: '',
          locationName: defaultBranch,
          deviceType: 'biomax',
          ipAddress: ''
        });
        await loadDevices();
      } else {
        setFormError(result?.error || 'Registration failed. Check server response.');
      }
    } catch (err) {
      setFormError(err.message || 'Error occurred while registering biometric device.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Open Edit Machine modal
  const handleOpenEdit = (device) => {
    setEditingDevice(device);
    const validLoc = (orgBranches && orgBranches.includes(device.locationName))
      ? device.locationName
      : defaultBranch;
    setEditForm({
      deviceName: device.deviceName || '',
      locationName: validLoc,
      ipAddress: device.ipAddress || '',
      status: device.status || 'active',
      deviceType: device.deviceType || 'biomax'
    });
    setEditError('');
    setIsEditModalOpen(true);
  };

  // Submit Machine Edit
  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editingDevice) return;
    setEditError('');

    const name = editForm.deviceName.trim();
    const loc = editForm.locationName.trim() || defaultBranch;

    if (!name) {
      setEditError('Device name cannot be blank.');
      return;
    }
    if (!loc) {
      setEditError('Please select a defined Location / Branch.');
      return;
    }

    setIsEditSubmitting(true);
    try {
      const res = await updateBiometricDevice({
        deviceId: editingDevice.deviceId,
        orgKey: currentOrgKey,
        deviceName: name,
        locationName: loc,
        ipAddress: editForm.ipAddress.trim() || null,
        status: editForm.status,
        deviceType: editForm.deviceType
      });

      if (res && res.ok) {
        toast(`Biometric machine "${name}" updated successfully`, 'success');
        setIsEditModalOpen(false);
        setEditingDevice(null);
        await loadDevices();
      } else {
        setEditError(res?.error || 'Failed to update machine. Check server logs.');
      }
    } catch (err) {
      setEditError(err.message || 'Error occurred while saving machine updates.');
    } finally {
      setIsEditSubmitting(false);
    }
  };

  // Toggle active / inactive machine status
  const handleToggleStatus = async (device) => {
    const prevStatus = device.status;
    const newStatus = prevStatus === 'inactive' ? 'active' : 'inactive';
    setDevices(prev => prev.map(item => (item.deviceId === device.deviceId ? { ...item, status: newStatus } : item)));
    try {
      const res = await updateBiometricDevice({
        deviceId: device.deviceId,
        orgKey: currentOrgKey,
        status: newStatus
      });
      if (res && res.ok) {
        toast(`Machine "${device.deviceName}" marked as ${newStatus.toUpperCase()}`, 'success');
        await loadDevices({ silent: true });
      } else {
        setDevices(prev => prev.map(item => (item.deviceId === device.deviceId ? { ...item, status: prevStatus } : item)));
        toast(res?.error || `Failed to update status to ${newStatus}`, 'error');
      }
    } catch (err) {
      setDevices(prev => prev.map(item => (item.deviceId === device.deviceId ? { ...item, status: prevStatus } : item)));
      toast(`Error updating machine status: ${err.message}`, 'error');
    }
  };

  // Delete biometric machine from PostgreSQL registry
  const handleDeleteDevice = async (device) => {
    const msg = `Are you sure you want to delete biometric machine "${device.deviceName}" (${device.serialNumber || device.deviceId})?\n\nThis will permanently remove it from the PostgreSQL database.`;
    if (!window.confirm(msg)) return;

    try {
      const res = await deleteBiometricDevice(device.deviceId, currentOrgKey);
      if (res && res.ok) {
        toast(`Machine "${device.deviceName}" deleted from PostgreSQL database`, 'success');
        await loadDevices();
      } else {
        toast(res?.error || 'Failed to delete machine from database', 'error');
      }
    } catch (err) {
      toast(`Error deleting machine: ${err.message}`, 'error');
    }
  };

  // Format heartbeat timestamp
  const formatHeartbeat = (ts) => {
    if (!ts) return 'Never connected';
    try {
      const d = new Date(ts);
      if (isNaN(d.getTime())) return 'Never';
      return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });
    } catch (e) {
      return 'Invalid date';
    }
  };

  return (
    <div id="admin-pane-devices" style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {/* Header Banner */}
          <div
            className="rounded-2xl bg-white dark:bg-slate-900 px-4 sm:px-5 py-4 flex items-center gap-3 shadow-xs"
            style={{ border: '1.5px solid #FECACA', borderTop: '4px solid #DC2626' }}
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 6px 16px rgba(220, 38, 38, 0.28)'
              }}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-base shrink-0"
            >
              <i className="fa-solid fa-server"></i>
            </div>
            <h2
              className="font-black text-slate-900 dark:text-white tracking-tight"
              style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
            >
              Machine Status
            </h2>
          </div>

          {/* Machine Directory Card */}
          <div
            className="p-5 md:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-red-200/80 border-t-4 border-t-red-600 dark:border-white/10 shadow-sm space-y-4"
          >
            {/* Filters and Search Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-red-100 dark:border-white/10">
              <div className="relative flex-1 max-w-md">
                <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-red-400"></i>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by machine name, serial #, or branch..."
                  className="w-full bg-slate-50/70 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-red-400 focus:ring-2 focus:ring-red-100 transition"
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Status Filter */}
                <div className="inline-flex items-center p-1 rounded-xl text-xs gap-1" style={{ background: '#FEF2F2', border: '1px solid #FECACA' }}>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('ALL')}
                    className="px-3 py-1 rounded-lg font-bold transition cursor-pointer"
                    style={
                      statusFilter === 'ALL'
                        ? { background: '#DC2626', color: '#FFFFFF' }
                        : { background: '#FFFFFF', color: '#475569' }
                    }
                  >
                    All ({devices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('ONLINE')}
                    className="px-3 py-1 rounded-lg font-bold transition cursor-pointer"
                    style={
                      statusFilter === 'ONLINE'
                        ? { background: '#16A34A', color: '#FFFFFF' }
                        : { background: '#FFFFFF', color: '#15803D' }
                    }
                  >
                    Online ({metrics.onlineCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('OFFLINE')}
                    className="px-3 py-1 rounded-lg font-bold transition cursor-pointer"
                    style={
                      statusFilter === 'OFFLINE'
                        ? { background: '#B91C1C', color: '#FFFFFF' }
                        : { background: '#FFFFFF', color: '#B91C1C' }
                    }
                  >
                    Offline ({metrics.offlineCount})
                  </button>
                </div>

                {canManageDevices && (
                  <button
                    type="button"
                    onClick={() => {
                      setFormError('');
                      setIsAddModalOpen(true);
                    }}
                    className="px-3 py-2 rounded-xl active:scale-95 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                    style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF', border: '1px solid #B91C1C', boxShadow: '0 4px 12px rgba(220,38,38,0.24)' }}
                  >
                    <i className="fa-solid fa-plus text-[10px]"></i>
                    <span>Add Machines</span>
                  </button>
                )}
              </div>
            </div>

            {/* Live Syncing / Processing Banner */}
            {syncBanner && (
              <div
                className={`px-4 py-3 rounded-2xl border flex items-center justify-between gap-3 text-xs font-bold ${
                  syncBanner.phase === 'done'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : syncBanner.phase === 'waiting'
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <i
                    className={`fa-solid ${
                      syncBanner.phase === 'done'
                        ? 'fa-circle-check text-emerald-600'
                        : syncBanner.phase === 'waiting'
                          ? 'fa-clock text-amber-600'
                          : 'fa-spinner fa-spin text-red-600'
                    } text-sm`}
                  ></i>
                  <span>{syncBanner.message}</span>
                </div>
                {syncBanner.phase !== 'syncing' && (
                  <button
                    type="button"
                    onClick={() => setSyncBanner(null)}
                    className="text-xs opacity-70 hover:opacity-100 cursor-pointer px-1.5"
                    aria-label="Dismiss sync status"
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                )}
              </div>
            )}

            {/* Devices Table */}
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-white/10 text-[10px] font-mono text-slate-400 uppercase">
                    <th className="py-2.5 pr-4">Machine Name</th>
                    <th className="py-2.5 pr-4">Serial Number</th>
                    <th className="py-2.5 pr-4">Location / Branch</th>
                    <th className="py-2.5 pr-4 text-center">Status</th>
                    <th className="py-2.5 pr-4">Last Heartbeat</th>
                    <th className="py-2.5 pr-4 text-right">Type</th>
                    {canManageDevices && <th className="py-2.5 text-right pl-3">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06] font-mono text-[11px]">
                  {isLoading ? (
                    <tr>
                      <td colSpan={canManageDevices ? 7 : 6} className="py-10 text-center text-slate-400">
                        <i className="fa-solid fa-spinner fa-spin mr-2"></i>
                        Loading registered biometric machines...
                      </td>
                    </tr>
                  ) : error ? (
                    <tr>
                      <td colSpan={canManageDevices ? 8 : 7} className="py-8 text-center text-rose-500 font-sans">
                        <i className="fa-solid fa-circle-exclamation mr-1.5"></i>
                        {error}
                      </td>
                    </tr>
                  ) : filteredDevices.length === 0 ? (
                    <tr>
                      <td colSpan={canManageDevices ? 8 : 7} className="py-10 text-center text-slate-400 font-sans">
                        No biometric terminals match the specified criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredDevices.map(d => {
                      const online = isDeviceOnline(d);
                      const noteKey = d.deviceId || d.serialNumber;
                      const savedNote = rowNotes[noteKey] || '';
                      return (
                        <tr key={d.deviceId || d.serialNumber} className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition">
                          {/* Machine Name */}
                          <td className="py-3 pr-4">
                            <div className="font-sans font-bold text-slate-900 dark:text-white flex items-center gap-2">
                              <i className="fa-solid fa-fingerprint text-red-600 text-xs"></i>
                              <span>{d.deviceName || 'Biometric Terminal'}</span>
                            </div>
                          </td>

                          {/* Serial Number */}
                          <td className="py-3 pr-4">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/10 font-mono font-bold text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/10">
                              {d.serialNumber || '—'}
                            </span>
                          </td>

                          {/* Location / Branch */}
                          <td className="py-3 pr-4 font-sans">
                            <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                              <i className="fa-solid fa-location-dot text-red-500 text-[10px]"></i>
                              <span>{d.locationName || 'HQ'}</span>
                            </span>
                          </td>

                          {/* Working / Offline / Inactive Status */}
                          <td className="py-3 pr-4 text-center">
                            {d.status === 'inactive' ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                <span>INACTIVE</span>
                              </span>
                            ) : online ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                                <span>ONLINE</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-400 border border-slate-200 dark:border-white/10">
                                <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                                <span>OFFLINE</span>
                              </span>
                            )}
                          </td>

                          {/* Last Heartbeat */}
                          <td className="py-3 pr-4 text-slate-500 dark:text-slate-400 font-sans text-xs">
                            <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                              {formatHeartbeat(d.lastHeartbeatAt)}
                            </div>
                          </td>

                          {/* Device Type */}
                          <td className="py-3 pr-4 text-right">
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200/80 dark:border-red-800/40">
                              {d.deviceType || 'BioMax'}
                            </span>
                          </td>

                          {/* Management Actions */}
                          {canManageDevices && (
                            <td className="py-3 text-right pl-3">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleTriggerAdmsSync(d)}
                                  disabled={isSyncingAdms || d.status === 'inactive'}
                                  className="px-2.5 h-7 rounded-lg transition cursor-pointer inline-flex items-center gap-1.5 text-[11px] font-bold whitespace-nowrap hover:opacity-85 disabled:opacity-50 disabled:cursor-not-allowed"
                                  style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                                  title={`Sync attendance data from ${d.displayName || d.locationName || d.serialNumber}`}
                                  aria-label={`Sync data from ${d.displayName || d.serialNumber}`}
                                >
                                  <i className={`fa-solid ${syncingDeviceSn && syncingDeviceSn === d.serialNumber ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-down'} text-[11px]`}></i>
                                  <span>{syncingDeviceSn && syncingDeviceSn === d.serialNumber ? 'Syncing...' : 'Sync'}</span>
                                </button>
                                <YesNoPill
                                  value={d.status !== 'inactive'}
                                  yesLabel="ON"
                                  noLabel="OFF"
                                  onChange={() => handleToggleStatus(d)}
                                  title={d.status === 'inactive' ? 'Deactivated — Click ON to Activate' : 'Activated — Click OFF to Deactivate'}
                                />
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(d)}
                                  className="w-7 h-7 rounded-lg transition cursor-pointer inline-flex items-center justify-center hover:opacity-85"
                                  style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                                  title="Edit Machine Details"
                                  aria-label="Edit Machine Details"
                                >
                                  <i className="fa-solid fa-pen-to-square text-xs"></i>
                                </button>
                                {['owner', 'ceo', 'super_admin'].includes(String(currentUser?.role || '').trim().toLowerCase()) && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteDevice(d)}
                                    className="w-7 h-7 rounded-lg transition cursor-pointer inline-flex items-center justify-center hover:opacity-85"
                                    style={{ background: '#FEE2E2', color: '#DC2626', border: '1px solid #FCA5A5' }}
                                    title="Delete Biometric Machine"
                                    aria-label="Delete Biometric Machine"
                                  >
                                    <i className="fa-solid fa-trash-can text-xs"></i>
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ADD MACHINE MODAL */}
          {isAddModalOpen && (
            <ModalPortal>
            <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
              <div className="bg-white dark:bg-[#151D2A] rounded-2xl border border-slate-200 dark:border-white/10 shadow-2xl w-full max-w-md overflow-hidden flex flex-col transform transition-all animate-scale-up">
                <div className="px-6 py-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-white/[0.02]">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-cyan-500/10 text-cyan-600 flex items-center justify-center font-bold">
                      <i className="fa-solid fa-server text-sm"></i>
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Register Biometric Machine</h3>
                      <p className="text-[11px] text-slate-400">Add physical terminal to organizational registry</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsAddModalOpen(false)}
                    className="w-7 h-7 rounded-lg flex items-center justify-center transition cursor-pointer"
                    style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  >
                    <i className="fa-solid fa-xmark text-xs"></i>
                  </button>
                </div>

                <form onSubmit={handleAddSubmit} className="p-6 space-y-4">
                  {formError && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2">
                      <i className="fa-solid fa-circle-exclamation mt-0.5 text-xs shrink-0"></i>
                      <span>{formError}</span>
                    </div>
                  )}

                  {/* Machine Name */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Machine Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={form.deviceName}
                      onChange={(e) => setForm({ ...form, deviceName: e.target.value })}
                      placeholder="e.g. Hadapsar Showroom Entrance BioMax"
                      className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                    />
                  </div>

                  {/* Serial Number */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Hardware Serial Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={form.serialNumber}
                      onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
                      placeholder="e.g. BM60W-YASH-002"
                      className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                    />
                    <span className="text-[10px] text-slate-400 block">Must be unique per terminal.</span>
                  </div>

                  {/* Location / Branch */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Location / Branch
                    </label>
                    <select
                      value={form.locationName}
                      onChange={(e) => setForm({ ...form, locationName: e.target.value })}
                      className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40 cursor-pointer"
                    >
                      {(!orgBranches || orgBranches.length === 0) ? (
                        <option value="">No branches defined</option>
                      ) : (
                        orgBranches.map(branch => (
                          <option key={branch} value={branch}>{branch}</option>
                        ))
                      )}
                    </select>
                  </div>

                  {/* Device Type */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Terminal Protocol
                    </label>
                    <select
                      value={form.deviceType}
                      onChange={(e) => setForm({ ...form, deviceType: e.target.value })}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40 cursor-pointer"
                    >
                      <option value="biomax">BioMax (ADMS Push)</option>
                      <option value="essl">eSSL (SilkBio / eTimeTrack)</option>
                      <option value="generic_adms">Generic ADMS Terminal</option>
                      <option value="simulator">Software Simulator</option>
                    </select>
                  </div>

                  {/* IP Address (Optional) */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Static IP Address <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      value={form.ipAddress}
                      onChange={(e) => setForm({ ...form, ipAddress: e.target.value })}
                      placeholder="e.g. 192.168.1.201"
                      className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                    />
                  </div>

                  <div className="pt-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIsAddModalOpen(false)}
                      className="px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer"
                      style={{ background: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="px-4 py-2 rounded-xl active:scale-95 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF', border: '1px solid #B91C1C' }}
                    >
                      {isSubmitting ? (
                        <>
                          <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                          <span>Registering...</span>
                        </>
                      ) : (
                        <>
                          <i className="fa-solid fa-check text-xs"></i>
                          <span>Save Machine</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>
            </ModalPortal>
          )}

          {/* EDIT MACHINE MODAL */}
          {isEditModalOpen && editingDevice && (
            <ModalPortal>
            <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
              <div className="bg-white dark:bg-[#151D2A] rounded-2xl border border-slate-200 dark:border-white/10 shadow-2xl w-full max-w-md overflow-hidden flex flex-col transform transition-all animate-scale-up">
                <div className="px-6 py-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-white/[0.02]">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center font-bold">
                      <i className="fa-solid fa-pen-to-square text-sm"></i>
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Edit Biometric Machine</h3>
                      <p className="text-[11px] text-slate-400 font-mono">SN: {editingDevice.serialNumber || editingDevice.deviceId}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setIsEditModalOpen(false); setEditingDevice(null); }}
                    className="w-8 h-8 rounded-xl flex items-center justify-center transition cursor-pointer"
                    style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  >
                    <i className="fa-solid fa-xmark text-sm"></i>
                  </button>
                </div>

                <form onSubmit={handleEditSubmit} className="p-6 space-y-4">
                  {editError && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                      <i className="fa-solid fa-circle-exclamation shrink-0"></i>
                      <span>{editError}</span>
                    </div>
                  )}

                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                      Machine / Terminal Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={editForm.deviceName}
                      onChange={(e) => setEditForm({ ...editForm, deviceName: e.target.value })}
                      placeholder="e.g. Workshop Gate A Terminal"
                      className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                        Location / Branch
                      </label>
                      <select
                        value={editForm.locationName}
                        onChange={(e) => setEditForm({ ...editForm, locationName: e.target.value })}
                        className="w-full bg-slate-50 dark:bg-[#1A2333] border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                      >
                        {(!orgBranches || orgBranches.length === 0) ? (
                          <option value="">No branches defined</option>
                        ) : (
                          orgBranches.map(branch => (
                            <option key={branch} value={branch}>{branch}</option>
                          ))
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                        Operational Status
                      </label>
                      <select
                        value={editForm.status}
                        onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                        className="w-full bg-slate-50 dark:bg-[#1A2333] border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                      >
                        <option value="active">Active (Operational)</option>
                        <option value="inactive">Inactive (Deactivated)</option>
                        <option value="maintenance">Maintenance</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                        Hardware Type
                      </label>
                      <select
                        value={editForm.deviceType}
                        onChange={(e) => setEditForm({ ...editForm, deviceType: e.target.value })}
                        className="w-full bg-slate-50 dark:bg-[#1A2333] border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                      >
                        <option value="biomax">BioMax Terminal</option>
                        <option value="essl">eSSL SilkBio</option>
                        <option value="generic_adms">Generic ADMS</option>
                        <option value="simulator">Virtual Simulator</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                        Static IP Address
                      </label>
                      <input
                        type="text"
                        value={editForm.ipAddress}
                        onChange={(e) => setEditForm({ ...editForm, ipAddress: e.target.value })}
                        placeholder="e.g. 192.168.1.201"
                        className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                      />
                    </div>
                  </div>

                  <div className="pt-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => { setIsEditModalOpen(false); setEditingDevice(null); }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer"
                      style={{ background: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isEditSubmitting}
                      className="px-4 py-2 rounded-xl active:scale-95 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF', border: '1px solid #B91C1C' }}
                    >
                      {isEditSubmitting ? (
                        <>
                          <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                          <span>Saving Changes...</span>
                        </>
                      ) : (
                        <>
                          <i className="fa-solid fa-check text-xs"></i>
                          <span>Save Changes</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>
            </ModalPortal>
          )}
          {/* Machine Employee Selection Popup Card (Selective Sync) */}
          {syncModalOpen && (() => {
            const isRecentlyActive = (u) => {
              if (activeWindowDays === 0) return true;
              if (u.daysSinceLastPunch === null || u.daysSinceLastPunch === undefined) return false;
              return Number(u.daysSinceLastPunch) <= activeWindowDays;
            };
            const formatLastPunch = (u) => {
              if (!u.lastPunchAt) return 'No punches';
              const d = Number(u.daysSinceLastPunch);
              if (d === 0) return 'Today';
              if (d === 1) return '1d ago';
              return `${d}d ago`;
            };

            const selectedPinSet = new Set(selectedPins.map((p) => String(p)));
            const searchEval = evaluateSyncSearch(stagingUsers, stagingSearch);
            const totalCount = stagingUsers.length;
            const ignoredCount = stagingUsers.filter((u) => Boolean(u.isIgnored)).length;
            const existingCount = stagingUsers.filter((u) => Boolean(u.alreadyExists) && !u.isIgnored).length;
            const newCount = stagingUsers.filter((u) => !u.alreadyExists && !u.isIgnored && isRecentlyActive(u)).length;
            const selectedInMachineCount = stagingUsers.filter((u) =>
              selectedPinSet.has(String(u.pin))
            ).length;

            const filteredStaged = searchEval.matchedUsers.filter((u) => {
              if (stagingFilterTab === 'ignored') return Boolean(u.isIgnored);
              if (stagingFilterTab === 'new') return !u.alreadyExists && !u.isIgnored && isRecentlyActive(u);
              if (stagingFilterTab === 'existing') return Boolean(u.alreadyExists) && !u.isIgnored;
              if (stagingFilterTab === 'selected') return selectedPinSet.has(String(u.pin));
              return !u.isIgnored && isRecentlyActive(u);
            });

            const handleIgnoreAction = async (mode) => {
              if (selectedPins.length === 0 || isUpdatingIgnore) return;
              setIsUpdatingIgnore(true);
              try {
                const res = await updateAdmsIgnoredPins({
                  orgKey: currentOrgKey || 'yashhonda',
                  action: mode,
                  pins: selectedPins
                });
                if (!res || !res.ok) {
                  toast(res?.error || 'Failed to update Ignore List.', 'error');
                  return;
                }
                const ignoredSet = new Set((res.ignoredPins || []).map((p) => String(p).trim()));
                setStagingUsers((prev) =>
                  prev.map((u) => ({ ...u, isIgnored: ignoredSet.has(String(u.pin).trim()) }))
                );
                setSelectedPins([]);
                toast(res.message || 'Ignore List updated.', 'success');
              } catch (err) {
                toast(err?.message || 'Failed to update Ignore List.', 'error');
              } finally {
                setIsUpdatingIgnore(false);
              }
            };

            const filteredPins = filteredStaged.map((u) => String(u.pin));
            const matchedInViewCount = filteredPins.filter((pin) => selectedPinSet.has(pin)).length;
            const allFilteredSelected =
              filteredPins.length > 0 && matchedInViewCount === filteredPins.length;

            const missingPreview = searchEval.missingPins.slice(0, 12).join(', ');
            const missingOverflowCount = Math.max(0, searchEval.missingPins.length - 12);

            const handleStagingSearchPaste = (e) => {
              const pasted = e.clipboardData?.getData('text/plain');
              const normalized = formatPastedSyncQuery(pasted);
              if (!normalized) return;
              e.preventDefault();
              const input = e.currentTarget;
              const start = input.selectionStart ?? stagingSearch.length;
              const end = input.selectionEnd ?? stagingSearch.length;
              const before = stagingSearch.slice(0, start).trimEnd();
              const after = stagingSearch.slice(end).trimStart();
              const leftSep = before && !before.endsWith(',') ? ', ' : (before ? ' ' : '');
              const rightSep = after && !after.startsWith(',') ? ', ' : (after ? ' ' : '');
              setStagingSearch(`${before}${leftSep}${normalized}${rightSep}${after}`);
            };

            const filterTabs = [
              { id: 'existing', label: `In Dashboard (${existingCount})` },
              { id: 'new', label: `New & Active (${newCount})` },
              { id: 'all', label: `All Active (${existingCount + newCount})` },
              { id: 'selected', label: `Selected (${selectedInMachineCount})` },
              { id: 'ignored', label: `Ignored (${ignoredCount})` }
            ];

            return (
              <ModalPortal>
              <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs overflow-y-auto">
                <div
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200 border-t-4 border-t-red-600 shadow-2xl w-full max-w-2xl"
                  style={{ maxHeight: '88dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
                >
                  {/* Header */}
                  <div className="px-5 py-4 border-b border-red-100 flex items-center justify-between gap-3 bg-red-50/40" style={{ flexShrink: 0 }}>
                    <div>
                      <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                        Select Employees to Sync from Machine
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Only ticked employees and their attendance (Nov 1 – Today) will be saved to dashboard. Unselected users are ignored.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleCancelSyncModal}
                      className="w-8 h-8 rounded-full bg-white border border-red-200 text-red-600 hover:bg-red-50 flex items-center justify-center cursor-pointer shrink-0"
                      aria-label="Close"
                    >
                      <i className="fa-solid fa-xmark text-sm"></i>
                    </button>
                  </div>

                  {/* Body */}
                  <div className="p-4 gap-3" style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                    {isFetchingStaging && stagingUsers.length === 0 ? (
                      <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
                        <i className="fa-solid fa-spinner fa-spin text-2xl text-red-600"></i>
                        <div className="text-sm font-bold text-slate-800">
                          Processing... Fetching registered users from biometric machine...
                        </div>
                        <p className="text-xs text-slate-500 max-w-sm">
                          Waiting for the connected BioMax terminal to respond. You can also click Refresh List below.
                        </p>
                        <button
                          type="button"
                          onClick={loadStagingUsersSnapshot}
                          className="px-3.5 py-1.5 rounded-lg text-xs font-bold border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
                        >
                          Refresh List
                        </button>
                      </div>
                    ) : stagingUsers.length === 0 ? (
                      <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
                        <i className="fa-solid fa-plug-circle-exclamation text-2xl text-amber-500"></i>
                        <div className="text-sm font-bold text-slate-800">
                          No users received from machine yet
                        </div>
                        <p className="text-xs text-slate-500 max-w-sm">
                          Make sure the biometric machine is powered on and connected to the internet, then click Refresh List.
                        </p>
                        <button
                          type="button"
                          onClick={loadStagingUsersSnapshot}
                          className="px-3.5 py-1.5 rounded-lg text-xs font-bold border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
                        >
                          Refresh List
                        </button>
                      </div>
                    ) : (
                      <>
                        {/* Search & Bulk Select Bar */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2" style={{ flexShrink: 0 }}>
                          <div
                            className="flex items-center gap-2 flex-1 border border-slate-200 rounded-lg bg-white focus-within:border-red-400"
                            style={{ padding: '0 10px', minWidth: 0 }}
                          >
                            <i className="fa-solid fa-magnifying-glass text-xs text-slate-400 shrink-0" aria-hidden="true"></i>
                            <input
                              type="text"
                              value={stagingSearch}
                              onChange={(e) => setStagingSearch(e.target.value)}
                              onPaste={handleStagingSearchPaste}
                              placeholder="Search name, range (1-51), or paste IDs (3447, 673002, 736)..."
                              className="w-full text-xs bg-transparent focus:outline-none"
                              style={{ border: 'none', boxShadow: 'none', padding: '7px 0', outline: 'none' }}
                            />
                            {stagingSearch && (
                              <button
                                type="button"
                                onClick={() => setStagingSearch('')}
                                className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                                title="Clear search"
                                aria-label="Clear search"
                                style={{ padding: '2px 4px', background: 'transparent', border: 'none' }}
                              >
                                <i className="fa-solid fa-circle-xmark text-xs"></i>
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0" style={{ flexWrap: 'wrap' }}>
                            <span className="px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 text-xs font-bold text-red-700">
                              {selectedInMachineCount} / {totalCount} selected
                            </span>
                            <button
                              type="button"
                              disabled={filteredPins.length === 0}
                              onClick={() => {
                                if (allFilteredSelected) {
                                  const dropSet = new Set(filteredPins);
                                  setSelectedPins((prev) => prev.filter((p) => !dropSet.has(String(p))));
                                } else {
                                  setSelectedPins((prev) => Array.from(new Set([...prev.map(String), ...filteredPins])));
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer disabled:cursor-not-allowed"
                              style={{
                                backgroundColor: allFilteredSelected ? '#FFFFFF' : '#DC2626',
                                color: allFilteredSelected ? '#334155' : '#FFFFFF',
                                borderColor: allFilteredSelected ? '#CBD5E1' : '#DC2626',
                                opacity: filteredPins.length === 0 ? 0.5 : 1
                              }}
                              title={
                                allFilteredSelected
                                  ? 'Untick currently visible employees'
                                  : 'Add all currently visible employees to your selection'
                              }
                            >
                              {allFilteredSelected
                                ? `Untick Shown (${filteredPins.length})`
                                : (searchEval.hasQuery || stagingFilterTab !== 'all')
                                  ? `Tick Matched (${filteredPins.length})`
                                  : `Select All (${filteredPins.length})`}
                            </button>
                            <button
                              type="button"
                              onClick={loadStagingUsersSnapshot}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
                              title="Refresh machine user list"
                            >
                              <i className="fa-solid fa-arrows-rotate"></i>
                            </button>
                          </div>
                        </div>

                        {/* Smart Search Tip / Missing ID Audit Banner */}
                        {!searchEval.hasQuery ? (
                          <div
                            style={{
                              flexShrink: 0,
                              fontSize: '11px',
                              color: '#64748B',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '8px',
                              flexWrap: 'wrap'
                            }}
                          >
                            <span>
                              Tip: Paste random IDs from Excel (e.g. <strong>3447, 673002, 736</strong>) or a range (<strong>1-51</strong>), then click <strong>Tick Matched</strong>.
                            </span>
                            {selectedInMachineCount > 0 && (
                              <button
                                type="button"
                                onClick={() => setSelectedPins([])}
                                style={{
                                  background: 'transparent',
                                  border: 'none',
                                  color: '#DC2626',
                                  fontWeight: 700,
                                  fontSize: '11px',
                                  cursor: 'pointer',
                                  padding: 0
                                }}
                              >
                                Clear All Selected
                              </button>
                            )}
                          </div>
                        ) : searchEval.requestedPinCount > 0 && (
                          searchEval.missingPins.length > 0 ? (
                            <div
                              style={{
                                flexShrink: 0,
                                padding: '6px 10px',
                                borderRadius: '8px',
                                backgroundColor: '#FEF2F2',
                                border: '1px solid #FECACA',
                                color: '#991B1B',
                                fontSize: '11px',
                                fontWeight: 600,
                                lineHeight: 1.4
                              }}
                            >
                              <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: '6px', color: '#DC2626' }}></i>
                              <span>
                                <strong>{searchEval.matchedPinCount}</strong> matched &bull;{' '}
                                <strong>{searchEval.missingPins.length}</strong> not found on machine:{' '}
                                <span style={{ fontFamily: 'monospace' }}>
                                  {missingPreview}
                                  {missingOverflowCount > 0 ? ` (+${missingOverflowCount} more)` : ''}
                                </span>
                              </span>
                            </div>
                          ) : searchEval.isBulkMode && (
                            <div
                              style={{
                                flexShrink: 0,
                                padding: '6px 10px',
                                borderRadius: '8px',
                                backgroundColor: '#ECFDF5',
                                border: '1px solid #A7F3D0',
                                color: '#065F46',
                                fontSize: '11px',
                                fontWeight: 600
                              }}
                            >
                              <i className="fa-solid fa-circle-check" style={{ marginRight: '6px', color: '#059669' }}></i>
                              All <strong>{searchEval.matchedPinCount}</strong> requested Punch ID(s) found on machine.
                            </div>
                          )
                        )}

                        {/* Filter Tabs */}
                        <div
                          style={{
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            flexWrap: 'wrap'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            {filterTabs.map((tab) => {
                              const active = stagingFilterTab === tab.id;
                              return (
                                <button
                                  key={tab.id}
                                  type="button"
                                  onClick={() => setStagingFilterTab(tab.id)}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: '9999px',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    border: active ? '1px solid #DC2626' : '1px solid #E2E8F0',
                                    backgroundColor: active ? '#FEF2F2' : '#F8FAFC',
                                    color: active ? '#B91C1C' : '#475569'
                                  }}
                                >
                                  {tab.label}
                                </button>
                              );
                            })}
                          </div>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', marginRight: '2px' }}>Active:</span>
                            {[
                              { v: 7, l: '7d' },
                              { v: 15, l: '15d' },
                              { v: 30, l: '30d' },
                              { v: 60, l: '60d' },
                              { v: 0, l: 'All' }
                            ].map((w) => {
                              const active = activeWindowDays === w.v;
                              return (
                                <button
                                  key={w.v}
                                  type="button"
                                  onClick={() => setActiveWindowDays(w.v)}
                                  style={{
                                    padding: '2px 7px',
                                    borderRadius: '6px',
                                    fontSize: '10.5px',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    border: active ? '1px solid #0F172A' : '1px solid #CBD5E1',
                                    backgroundColor: active ? '#0F172A' : '#FFFFFF',
                                    color: active ? '#FFFFFF' : '#475569'
                                  }}
                                >
                                  {w.l}
                                </button>
                              );
                            })}
                          </div>
                          {searchEval.hasQuery && selectedInMachineCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedPins([])}
                              style={{
                                background: 'transparent',
                                border: 'none',
                                color: '#DC2626',
                                fontWeight: 700,
                                fontSize: '11px',
                                cursor: 'pointer',
                                padding: 0
                              }}
                            >
                              Clear All Selected
                            </button>
                          )}
                        </div>

                        {/* Checklist Table */}
                        <div
                          className="border border-slate-200 rounded-xl divide-y divide-slate-100 custom-scrollbar"
                          style={{ flex: '1 1 auto', minHeight: '160px', maxHeight: '46vh', overflowY: 'auto' }}
                        >
                          {filteredStaged.length === 0 ? (
                            <div className="py-10 px-4 text-center flex flex-col items-center justify-center gap-2">
                              <div className="text-xs font-bold text-slate-700">
                                No machine employees match this filter or search.
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setStagingSearch('');
                                  setStagingFilterTab('all');
                                }}
                                className="px-3 py-1 rounded-lg text-xs font-bold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Reset Search &amp; Tab
                              </button>
                            </div>
                          ) : (
                            filteredStaged.map((u) => {
                              const pinStr = String(u.pin);
                              const checked = selectedPinSet.has(pinStr);
                              return (
                                <label
                                  key={pinStr}
                                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer transition ${
                                    checked ? 'bg-red-50/50' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => {
                                        setSelectedPins((prev) =>
                                          prev.some((p) => String(p) === pinStr)
                                            ? prev.filter((p) => String(p) !== pinStr)
                                            : [...prev.map(String), pinStr]
                                        );
                                      }}
                                      className="w-4 h-4 rounded accent-red-600 cursor-pointer shrink-0"
                                    />
                                    <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-xs font-bold text-slate-700 shrink-0">
                                      #{pinStr}
                                    </span>
                                    <span className="text-xs font-bold text-slate-900 truncate">
                                      {u.name}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span
                                      style={{
                                        padding: '2px 7px',
                                        borderRadius: '9999px',
                                        fontSize: '10px',
                                        fontFamily: 'monospace',
                                        fontWeight: 700,
                                        backgroundColor: isRecentlyActive(u) && u.lastPunchAt ? '#ECFDF5' : '#F8FAFC',
                                        color: isRecentlyActive(u) && u.lastPunchAt ? '#047857' : '#64748B',
                                        border: isRecentlyActive(u) && u.lastPunchAt ? '1px solid #A7F3D0' : '1px solid #E2E8F0'
                                      }}
                                    >
                                      {formatLastPunch(u)}
                                    </span>
                                    {u.isIgnored ? (
                                      <span
                                        style={{ backgroundColor: '#F1F5F9', color: '#475569', border: '1px solid #CBD5E1' }}
                                        className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                                      >
                                        Ignored
                                      </span>
                                    ) : u.alreadyExists ? (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                        On Dashboard
                                      </span>
                                    ) : (
                                      <span
                                        style={{ backgroundColor: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE' }}
                                        className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                                      >
                                        New
                                      </span>
                                    )}
                                  </div>
                                </label>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Footer */}
                  <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5" style={{ flexShrink: 0 }}>
                    <div>
                      {stagingFilterTab === 'ignored' ? (
                        <button
                          type="button"
                          disabled={selectedPins.length === 0 || isUpdatingIgnore}
                          onClick={() => handleIgnoreAction('unignore_pins')}
                          style={{
                            backgroundColor: selectedPins.length === 0 ? '#E2E8F0' : '#ECFDF5',
                            color: selectedPins.length === 0 ? '#94A3B8' : '#047857',
                            border: '1px solid #A7F3D0'
                          }}
                          className="px-3 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:cursor-not-allowed flex items-center gap-1.5"
                        >
                          <i className="fa-solid fa-rotate-left text-[11px]"></i>
                          <span>Restore from Ignore ({selectedPins.length})</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={selectedPins.length === 0 || isUpdatingIgnore}
                          onClick={() => handleIgnoreAction('ignore_pins')}
                          style={{
                            backgroundColor: selectedPins.length === 0 ? '#E2E8F0' : '#FFFFFF',
                            color: selectedPins.length === 0 ? '#94A3B8' : '#475569',
                            border: '1px solid #CBD5E1'
                          }}
                          className="px-3 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:cursor-not-allowed flex items-center gap-1.5"
                        >
                          <i className="fa-solid fa-eye-slash text-[11px]"></i>
                          <span>Add to Ignore List ({selectedPins.length})</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleCancelSyncModal}
                        style={{ backgroundColor: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' }}
                        className="px-4 py-2 rounded-xl text-xs font-bold cursor-pointer hover:bg-slate-100"
                      >
                        Exit
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmSelectedSync}
                        disabled={selectedPins.length === 0 || isConfirmingSync}
                        style={{
                          background: selectedPins.length === 0 ? '#94A3B8' : 'linear-gradient(135deg, #DC2626, #B91C1C)',
                          color: '#FFFFFF'
                        }}
                        className="px-5 py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:cursor-not-allowed flex items-center gap-2"
                      >
                        <i className={`fa-solid ${isConfirmingSync ? 'fa-spinner fa-spin' : 'fa-check'}`}></i>
                        <span>
                          {isConfirmingSync
                            ? 'Saving & Syncing...'
                            : `Save & Sync Data (${selectedPins.length})`}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              </ModalPortal>
            );
          })()}

          <DeviceNotesSection isAddOpen={isAddNoteOpen} onCloseAdd={() => setIsAddNoteOpen(false)} />

          {/* Half-Screen Device Notepad Drawer */}
          <HalfScreenNotepadDrawer
            isOpen={Boolean(activeNoteDevice)}
            title={activeNoteDevice ? `Device Notepad — ${activeNoteDevice.name}` : 'Device Notepad'}
            subtitle={
              activeNoteDevice
                ? `${activeNoteDevice.locationName || 'Branch'} • SN: ${activeNoteDevice.serialNumber || activeNoteDevice.key}`
                : ''
            }
            content={noteDraft}
            onChangeContent={setNoteDraft}
            hasExistingNote={Boolean(activeNoteDevice && rowNotes[activeNoteDevice.key])}
            onSave={() => activeNoteDevice && handleSaveRowNote(activeNoteDevice.key)}
            onDelete={() => activeNoteDevice && handleDeleteRowNote(activeNoteDevice.key)}
            onClose={() => {
              setActiveNoteDevice(null);
              setNoteDraft('');
            }}
          />
    </div>
  );
}
