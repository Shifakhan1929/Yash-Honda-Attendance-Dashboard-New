import React, { useEffect, useMemo, useState } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { fetchGeofenceConfig, saveGeofenceConfig } from '../../api/apiClient';
import { friendlyLocName } from '../../utils/constants';
import ModalPortal from '../common/ModalPortal';

const PILL_STYLES = [
  'bg-red-50 text-red-700 border-red-200',
  'bg-blue-50 text-blue-700 border-blue-200',
  'bg-emerald-50 text-emerald-700 border-emerald-200',
  'bg-amber-50 text-amber-800 border-amber-200',
  'bg-purple-50 text-purple-700 border-purple-200',
  'bg-sky-50 text-sky-700 border-sky-200'
];

function roleBadgeClass(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'admin') return 'bg-red-50 text-red-700 border border-red-200';
  if (r === 'manager' || r === 'hr') return 'bg-blue-50 text-blue-700 border border-blue-200';
  return 'bg-slate-100 text-slate-700 border border-slate-200';
}

export default function GeofenceTab() {
  const { currentOrgKey, activeDepartments } = useOrgStore();
  const { provisionedUsers } = useAuth();
  const { toast } = useModal();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [locations, setLocations] = useState([]);
  const [allowedUsers, setAllowedUsers] = useState([]);
  const [search, setSearch] = useState('');

  // Location modal
  const [locModal, setLocModal] = useState(null); // null | { mode: 'add'|'edit', data }
  // User modal
  const [userModal, setUserModal] = useState(null); // null | { mode: 'add'|'edit', empKey, name, punch, phone, role, branch, locationIds }
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerRole, setPickerRole] = useState('ALL');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchGeofenceConfig(currentOrgKey || 'yashhonda')
      .then((res) => {
        if (cancelled) return;
        if (res && res.ok) {
          setLocations(Array.isArray(res.locations) ? res.locations : []);
          setAllowedUsers(Array.isArray(res.allowedUsers) ? res.allowedUsers : []);
        } else {
          toast(res?.error || 'Failed to load geofence settings.', 'error');
        }
      })
      .catch((err) => {
        if (!cancelled) toast(err?.message || 'Failed to load geofence settings.', 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentOrgKey, toast]);

  const persist = async (nextLocations, nextUsers, successMsg) => {
    setSaving(true);
    try {
      const res = await saveGeofenceConfig({
        orgKey: currentOrgKey || 'yashhonda',
        locations: nextLocations,
        allowedUsers: nextUsers
      });
      if (res && res.ok) {
        setLocations(Array.isArray(res.locations) ? res.locations : nextLocations);
        setAllowedUsers(Array.isArray(res.allowedUsers) ? res.allowedUsers : nextUsers);
        if (successMsg) toast(successMsg, 'success');
        return true;
      }
      toast(res?.error || 'Failed to save geofence settings.', 'error');
      return false;
    } catch (err) {
      toast(err?.message || 'Failed to save geofence settings.', 'error');
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Build selectable staff list from org employees (excluding Owner/CEO/Super Admin)
  const candidateStaff = useMemo(() => {
    const userRoleByKey = new Map();
    const userRoleByPhone = new Map();
    (provisionedUsers || []).forEach((u) => {
      const r = String(u.roleKey || u.role || 'Employee').trim();
      if (u.empKey) userRoleByKey.set(u.empKey, r);
      const p10 = String(u.phone || '').replace(/\D/g, '').slice(-10);
      if (p10.length === 10) userRoleByPhone.set(p10, r);
    });

    const list = [];
    const seen = new Set();
    (activeDepartments || []).forEach((dept) => {
      (dept?.employees || []).forEach((emp) => {
        const empKey = String(emp.empKey || emp.emp_key || (emp.punc ? `punc_${emp.punc}` : '')).trim();
        if (!empKey || seen.has(empKey)) return;
        const p10 = String(emp.phone || '').replace(/\D/g, '').slice(-10);
        const role =
          userRoleByKey.get(empKey) ||
          (p10.length === 10 ? userRoleByPhone.get(p10) : '') ||
          emp.role_key ||
          emp.role ||
          emp.extraMeta?.role ||
          'Employee';
        const rLower = String(role).trim().toLowerCase();
        if (rLower === 'owner' || rLower === 'ceo' || rLower === 'super_admin') return;
        seen.add(empKey);
        list.push({
          empKey,
          name: String(emp.name || 'Employee').trim(),
          punch: String(emp.punc || emp.punch || '').trim(),
          phone: p10,
          role: String(role).trim(),
          branch: String(emp.loc || dept?.name || '').trim()
        });
      });
    });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [activeDepartments, provisionedUsers]);

  const locIndexMap = useMemo(() => {
    const map = new Map();
    locations.forEach((loc, idx) => map.set(loc.id, { loc, idx }));
    return map;
  }, [locations]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allowedUsers.filter((u) => {
      if (!q) return true;
      const locNames = (u.locationIds || [])
        .map((id) => locIndexMap.get(id)?.loc?.name || '')
        .join(' ')
        .toLowerCase();
      return (
        String(u.name || '').toLowerCase().includes(q) ||
        String(u.punch || '').toLowerCase().includes(q) ||
        String(u.role || '').toLowerCase().includes(q) ||
        String(u.branch || '').toLowerCase().includes(q) ||
        locNames.includes(q)
      );
    });
  }, [allowedUsers, search, locIndexMap]);

  const staffCountForLoc = (locId) =>
    allowedUsers.filter((u) => u.active !== false && (u.locationIds || []).includes(locId)).length;

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      toast('Geolocation is not supported by this browser.', 'warning');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocModal((prev) =>
          prev
            ? {
                ...prev,
                data: {
                  ...prev.data,
                  lat: Number(pos.coords.latitude.toFixed(6)),
                  lng: Number(pos.coords.longitude.toFixed(6))
                }
              }
            : prev
        );
        toast('Captured your current GPS coordinates!', 'success');
      },
      (err) => toast(`Could not get GPS: ${err.message}`, 'error'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSaveLocation = async (e) => {
    e.preventDefault();
    if (!locModal) return;
    const { name, lat, lng, radiusMeters, active, id } = locModal.data;
    const cleanName = String(name || '').trim();
    const numLat = Number(lat);
    const numLng = Number(lng);
    const numRad = Math.max(10, Math.round(Number(radiusMeters || 150)));
    if (!cleanName) return toast('Location name is required.', 'warning');
    if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return toast('Valid latitude and longitude are required.', 'warning');

    let nextLocations;
    if (locModal.mode === 'edit') {
      nextLocations = locations.map((l) =>
        l.id === id ? { ...l, name: cleanName, lat: numLat, lng: numLng, radiusMeters: numRad, active: active !== false } : l
      );
    } else {
      nextLocations = [
        ...locations,
        { id: `geo_loc_${Date.now()}`, name: cleanName, lat: numLat, lng: numLng, radiusMeters: numRad, active: true }
      ];
    }
    const ok = await persist(nextLocations, allowedUsers, `Saved "${cleanName}" (${numRad}m radius).`);
    if (ok) setLocModal(null);
  };

  const handleToggleLoc = async (locId) => {
    const nextLocations = locations.map((l) => (l.id === locId ? { ...l, active: l.active === false } : l));
    await persist(nextLocations, allowedUsers, 'Location status updated.');
  };

  const handleDeleteLoc = async (locId, locName) => {
    const nextLocations = locations.filter((l) => l.id !== locId);
    const nextUsers = allowedUsers.map((u) => ({
      ...u,
      locationIds: (u.locationIds || []).filter((id) => id !== locId)
    }));
    await persist(nextLocations, nextUsers, `Removed location "${locName}".`);
  };

  const handleSaveUser = async (e) => {
    e.preventDefault();
    if (!userModal) return;
    if (!userModal.empKey) return toast('Please select an employee, manager, or admin.', 'warning');
    if (!Array.isArray(userModal.locationIds) || userModal.locationIds.length === 0) {
      return toast('Select at least one allowed geofence location.', 'warning');
    }
    const exists = allowedUsers.some((u) => u.empKey === userModal.empKey);
    const record = {
      empKey: userModal.empKey,
      name: userModal.name,
      punch: userModal.punch,
      phone: userModal.phone,
      role: userModal.role,
      branch: userModal.branch,
      locationIds: userModal.locationIds,
      active: userModal.active !== false,
      lastRemotePunch: userModal.lastRemotePunch || null
    };
    const nextUsers = exists
      ? allowedUsers.map((u) => (u.empKey === userModal.empKey ? record : u))
      : [...allowedUsers, record];
    const ok = await persist(locations, nextUsers, `Updated geofence access for ${record.name}.`);
    if (ok) setUserModal(null);
  };

  const handleRemoveUser = async (empKey, name) => {
    const nextUsers = allowedUsers.filter((u) => u.empKey !== empKey);
    await persist(locations, nextUsers, `Removed geofence access for ${name}.`);
  };

  const toggleUserLocationId = (locId) => {
    setUserModal((prev) => {
      if (!prev) return prev;
      const cur = new Set(prev.locationIds || []);
      if (cur.has(locId)) cur.delete(locId);
      else cur.add(locId);
      return { ...prev, locationIds: Array.from(cur) };
    });
  };

  const filteredCandidates = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return candidateStaff.filter((s) => {
      if (pickerRole !== 'ALL' && String(s.role || '').toLowerCase() !== pickerRole.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.punch.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q) ||
        s.branch.toLowerCase().includes(q)
      );
    });
  }, [candidateStaff, pickerSearch, pickerRole]);

  return (
    <div className="space-y-4">
      {/* Top Section: Geofence Locations & Radius Criteria (Mock A) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900 flex items-center gap-2">
            <i className="fa-solid fa-location-crosshairs text-red-600"></i>
            <span>Geofence Locations &amp; Radius Criteria</span>
          </h3>
          <p className="text-xs text-slate-500">
            Define target GPS coordinates and allowed punch-in/out radius (in meters). All remote punches carry a <strong>GEO</strong> tag.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            setLocModal({
              mode: 'add',
              data: { name: '', lat: '', lng: '', radiusMeters: 150, active: true }
            })
          }
          style={{ backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }}
          className="px-3.5 py-2 rounded-xl hover:opacity-90 text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer shrink-0"
        >
          <i className="fa-solid fa-plus text-[11px]"></i>
          <span>Add Location</span>
        </button>
      </div>

      {loading ? (
        <div className="p-8 rounded-2xl bg-white border border-slate-200 text-center text-xs text-slate-400">
          <i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>
          Loading geofence configuration...
        </div>
      ) : locations.length === 0 ? (
        <div className="p-6 rounded-2xl bg-white border border-dashed border-red-200 text-center text-xs text-slate-500">
          No geofence locations configured yet. Click <strong>Add Location</strong> to add Location 1 &amp; its radius.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {locations.map((loc, idx) => {
            const isActive = loc.active !== false;
            return (
              <div
                key={loc.id}
                className={`rounded-2xl bg-white border p-3.5 flex flex-col gap-2 transition ${
                  isActive ? 'border-slate-200 shadow-2xs' : 'border-slate-200 opacity-60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Location {idx + 1}
                    </div>
                    <div className="text-xs sm:text-sm font-extrabold text-slate-900 truncate" title={loc.name}>
                      {loc.name}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-extrabold font-mono bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                    {loc.radiusMeters} m
                  </span>
                </div>

                <div className="text-[10.5px] font-mono text-slate-500 truncate">
                  {Number(loc.lat).toFixed(5)}°, {Number(loc.lng).toFixed(5)}°
                </div>

                <div className="flex items-center justify-between pt-2 mt-auto border-t border-dashed border-slate-200">
                  <span className="text-[10.5px] font-semibold text-slate-500">
                    {staffCountForLoc(loc.id)} staff allowed
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setLocModal({ mode: 'edit', data: { ...loc } })}
                      className="px-1.5 py-0.5 rounded text-[10px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                      title="Edit location"
                    >
                      <i className="fa-solid fa-pen"></i>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteLoc(loc.id, loc.name)}
                      className="px-1.5 py-0.5 rounded text-[10px] font-bold text-red-600 hover:bg-red-50 cursor-pointer"
                      title="Delete location"
                    >
                      <i className="fa-solid fa-trash"></i>
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleToggleLoc(loc.id)}
                      className={`w-8 h-4.5 rounded-full p-0.5 transition cursor-pointer flex items-center ${
                        isActive ? 'bg-emerald-500 justify-end' : 'bg-slate-300 justify-start'
                      }`}
                      title={isActive ? 'Pause location' : 'Activate location'}
                    >
                      <span className="w-3.5 h-3.5 rounded-full bg-white shadow-sm block"></span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom Section: Single-Row Allowed Users Table (Mock A) */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs sm:text-sm font-extrabold text-slate-900">
              Allowed Users ({filteredUsers.length})
            </span>
            <div className="relative">
              <i className="fa-solid fa-magnifying-glass absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[10.5px]"></i>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, punch ID, role, location..."
                className="pl-7 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-56 focus:outline-none focus:border-red-400"
              />
            </div>
          </div>
          <button
            type="button"
            disabled={locations.length === 0}
            onClick={() => {
              setPickerSearch('');
              setPickerRole('ALL');
              setUserModal({
                mode: 'add',
                empKey: '',
                name: '',
                punch: '',
                phone: '',
                role: 'Employee',
                branch: '',
                locationIds: locations[0] ? [locations[0].id] : [],
                active: true
              });
            }}
            style={{ backgroundColor: locations.length === 0 ? '#94A3B8' : '#DC2626', color: '#FFFFFF', border: '1px solid transparent' }}
            className="px-3 py-1.5 rounded-xl hover:opacity-90 disabled:opacity-60 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-user-plus text-[11px]"></i>
            <span>Add Employee / Manager / Admin</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Punch</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Branch</th>
                <th className="px-3 py-2">Allowed Geofence Locations</th>
                <th className="px-3 py-2">Last Remote Punch</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs whitespace-nowrap">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    No users enabled for geofenced login &amp; logout yet.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u, idx) => (
                  <tr key={u.empKey} className="hover:bg-red-50/25 transition">
                    <td className="px-3 py-2 font-mono text-slate-400">{idx + 1}</td>
                    <td className="px-3 py-2 font-bold text-slate-900">{u.name}</td>
                    <td className="px-3 py-2 font-mono text-slate-600">{u.punch || '—'}</td>
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${roleBadgeClass(u.role)}`}>
                        {u.role || 'Employee'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{friendlyLocName(u.branch) || u.branch || '—'}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1 flex-nowrap">
                        {(u.locationIds || []).map((id) => {
                          const info = locIndexMap.get(id);
                          if (!info) return null;
                          const cls = PILL_STYLES[info.idx % PILL_STYLES.length];
                          return (
                            <span
                              key={id}
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${cls}`}
                            >
                              {info.loc.name} · {info.loc.radiusMeters}m
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                      {u.lastRemotePunch
                        ? `${u.lastRemotePunch.timeLabel} (${u.lastRemotePunch.action === 'logout' ? 'OUT' : 'IN'} · GEO)`
                        : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`text-[11px] font-extrabold ${u.active !== false ? 'text-emerald-600' : 'text-slate-400'}`}>
                        ● {u.active !== false ? 'Active' : 'Paused'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setUserModal({ mode: 'edit', ...u })}
                          className="px-2 py-1 rounded-lg border border-slate-200 text-[10.5px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveUser(u.empKey, u.name)}
                          className="px-2 py-1 rounded-lg border border-red-200 bg-red-50 text-[10.5px] font-bold text-red-700 hover:bg-red-100 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Location Modal */}
      {locModal && (
        <ModalPortal>
          <div
            style={{ zIndex: 99999, backgroundColor: 'rgba(15, 23, 42, 0.58)' }}
            className="fixed inset-0 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setLocModal(null)}
          >
            <form
              onSubmit={handleSaveLocation}
              onClick={(e) => e.stopPropagation()}
              style={{ borderTop: '4px solid #DC2626', backgroundColor: '#FFFFFF' }}
              className="w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-extrabold text-slate-900">
                  {locModal.mode === 'edit' ? 'Edit Geofence Location' : 'Add Geofence Location'}
                </h4>
                <button type="button" onClick={() => setLocModal(null)} className="text-slate-400 hover:text-red-600 cursor-pointer">
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Location Name</label>
                <input
                  type="text"
                  required
                  value={locModal.data.name}
                  onChange={(e) => setLocModal({ ...locModal, data: { ...locModal.data, name: e.target.value } })}
                  placeholder="e.g. Bigwing Showroom"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-red-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">Latitude</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={locModal.data.lat}
                    onChange={(e) => setLocModal({ ...locModal, data: { ...locModal.data, lat: e.target.value } })}
                    placeholder="18.5204"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:border-red-400"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">Longitude</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={locModal.data.lng}
                    onChange={(e) => setLocModal({ ...locModal, data: { ...locModal.data, lng: e.target.value } })}
                    placeholder="73.8567"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:border-red-400"
                  />
                </div>
              </div>

              <div className="flex items-end gap-2.5">
                <div className="flex-1">
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">Allowed Radius (meters)</label>
                  <input
                    type="number"
                    min={10}
                    max={50000}
                    required
                    value={locModal.data.radiusMeters}
                    onChange={(e) => setLocModal({ ...locModal, data: { ...locModal.data, radiusMeters: e.target.value } })}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:border-red-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleUseCurrentGps}
                  className="px-3 py-2 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 text-xs font-bold hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                >
                  <i className="fa-solid fa-crosshairs mr-1"></i>Use My GPS
                </button>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setLocModal(null)} className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{ backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }}
                  className="px-4 py-2 rounded-xl hover:opacity-90 text-xs font-bold cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Location'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Add / Edit Allowed User Modal */}
      {userModal && (
        <ModalPortal>
          <div
            style={{ zIndex: 99999, backgroundColor: 'rgba(15, 23, 42, 0.58)' }}
            className="fixed inset-0 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
            onClick={() => setUserModal(null)}
          >
            <form
              onSubmit={handleSaveUser}
              onClick={(e) => e.stopPropagation()}
              style={{
                borderTop: '4px solid #DC2626',
                backgroundColor: '#FFFFFF',
                width: '96vw',
                maxWidth: '1040px',
                maxHeight: '88dvh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden'
              }}
              className="rounded-2xl border border-slate-200 shadow-2xl"
            >
              {/* Fixed Header */}
              <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 bg-slate-50/70">
                <div className="min-w-0">
                  <h4 className="text-sm font-extrabold text-slate-900 truncate">
                    {userModal.mode === 'edit' ? `Edit Geofence Access — ${userModal.name}` : 'Add Staff to Geofenced Login & Logout'}
                  </h4>
                  {userModal.mode === 'add' && (
                    <p className="text-[11px] text-slate-500">
                      Showing {filteredCandidates.length} of {candidateStaff.length} staff (Owner excluded)
                      {userModal.name ? ` · Selected: ${userModal.name}` : ''}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setUserModal(null)}
                  className="w-8 h-8 rounded-lg bg-white border border-slate-200 text-slate-500 hover:text-red-600 flex items-center justify-center cursor-pointer shrink-0"
                  aria-label="Close"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3">
                {userModal.mode === 'add' && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[200px]">
                        <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                        <input
                          type="text"
                          autoFocus
                          value={pickerSearch}
                          onChange={(e) => setPickerSearch(e.target.value)}
                          placeholder="Search by name, punch ID, phone, branch, or role..."
                          className="w-full pl-8 pr-8 py-2 text-xs border border-slate-200 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:border-red-400"
                        />
                        {pickerSearch && (
                          <button
                            type="button"
                            onClick={() => setPickerSearch('')}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-600 cursor-pointer text-xs"
                            aria-label="Clear search"
                          >
                            <i className="fa-solid fa-xmark"></i>
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        {['ALL', 'Employee', 'Manager', 'Admin'].map((r) => {
                          const active = pickerRole === r;
                          return (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setPickerRole(r)}
                              style={
                                active
                                  ? { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                                  : { backgroundColor: '#F8FAFC', color: '#334155', border: '1px solid #CBD5E1' }
                              }
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer"
                            >
                              {r === 'ALL' ? 'All Roles' : r}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div
                      style={{ maxHeight: '42dvh' }}
                      className="overflow-y-auto border border-slate-200 rounded-xl p-2 bg-slate-50/60"
                    >
                      {filteredCandidates.length === 0 ? (
                        <div className="py-8 text-center text-xs text-slate-400">
                          No staff match your search.
                        </div>
                      ) : (
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
                            gap: '6px'
                          }}
                        >
                          {filteredCandidates.map((s) => {
                            const selected = userModal.empKey === s.empKey;
                            const branchLabel = s.branch ? (friendlyLocName(s.branch) || s.branch) : '';
                            return (
                              <button
                                key={s.empKey}
                                type="button"
                                onClick={() => setUserModal({ ...userModal, ...s })}
                                style={
                                  selected
                                    ? { backgroundColor: '#FEF2F2', borderColor: '#DC2626', color: '#991B1B' }
                                    : { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0', color: '#0F172A' }
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg border text-left text-xs flex items-center gap-2 hover:bg-red-50/40 cursor-pointer min-w-0 whitespace-nowrap"
                              >
                                <span className="font-bold truncate flex-1 min-w-0">{s.name}</span>
                                <span className="text-[10.5px] font-mono text-slate-500 shrink-0">#{s.punch || '—'}</span>
                                {branchLabel && (
                                  <span className="text-[10.5px] text-slate-500 truncate shrink-0" style={{ maxWidth: '100px' }}>
                                    {branchLabel}
                                  </span>
                                )}
                                <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold shrink-0 ${roleBadgeClass(s.role)}`}>
                                  {s.role}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1.5">
                    Allowed Geofence Locations
                  </label>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                      gap: '8px'
                    }}
                  >
                    {locations.map((loc) => {
                      const checked = (userModal.locationIds || []).includes(loc.id);
                      return (
                        <label
                          key={loc.id}
                          style={
                            checked
                              ? { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5', color: '#991B1B' }
                              : { backgroundColor: '#F8FAFC', borderColor: '#E2E8F0', color: '#334155' }
                          }
                          className="flex items-center gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer font-semibold min-w-0"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleUserLocationId(loc.id)}
                            className="accent-red-600 shrink-0"
                          />
                          <span className="truncate">{loc.name}</span>
                          <span className="ml-auto font-mono text-[10px] text-slate-500 shrink-0">{loc.radiusMeters}m</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Fixed Footer */}
              <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] text-slate-500 truncate">
                  {userModal.empKey ? (
                    <>Selected: <strong className="text-slate-900">{userModal.name}</strong> ({userModal.locationIds?.length || 0} location{userModal.locationIds?.length === 1 ? '' : 's'})</>
                  ) : (
                    'Select a staff member to continue'
                  )}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setUserModal(null)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || !userModal.empKey}
                    style={{
                      backgroundColor: !userModal.empKey ? '#94A3B8' : '#DC2626',
                      color: '#FFFFFF',
                      border: '1px solid transparent'
                    }}
                    className="px-4 py-2 rounded-xl hover:opacity-90 text-xs font-bold cursor-pointer disabled:cursor-not-allowed"
                  >
                    {saving ? 'Saving...' : 'Save Access'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
