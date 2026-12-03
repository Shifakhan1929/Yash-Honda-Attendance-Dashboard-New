// Discreet Platform Super Admin Console (visible ONLY to authenticated SUPER_ADMIN)

import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useModal } from '../../context/ModalContext';
import { useRules } from '../../context/RulesContext';
import {
  fetchSuperAdminOverview,
  toggleSuperAdminMfa,
  factoryResetAllData,
  deleteSuperAdminSettings,
  editSuperAdminOwner
} from '../../api/apiClient';

export default function SuperAdminTab() {
  const { currentUser, saveRbacConfig } = useAuth();
  const { reloadFromCloud, reloadShifts, reloadDefinedDeptsAndDesigs } = useOrgStore();
  const { loadOrgRules } = useRules();
  const { toast } = useModal();

  const [data, setData] = useState({ profile: null, owner: null, organizations: [], admins: [], auditLogs: [] });
  const [loading, setLoading] = useState(true);
  const [mfaSecretReveal, setMfaSecretReveal] = useState('');
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetting, setResetting] = useState(false);
  const [deletingSettings, setDeletingSettings] = useState(false);

  // Edit Owner state
  const [ownerForm, setOwnerForm] = useState({ name: '', phone: '', password: '' });
  const [savingOwner, setSavingOwner] = useState(false);

  const isSuper = String(currentUser?.role || '').trim().toUpperCase() === 'SUPER_ADMIN';

  const loadOverview = useCallback(async () => {
    if (!isSuper) return;
    setLoading(true);
    try {
      const res = await fetchSuperAdminOverview();
      if (res && res.ok) {
        setData({
          profile: res.profile || null,
          owner: res.owner || null,
          organizations: res.organizations || [],
          admins: res.admins || [],
          auditLogs: res.auditLogs || []
        });
        if (res.owner) {
          setOwnerForm({
            name: res.owner.name || '',
            phone: res.owner.phone || '',
            password: ''
          });
        }
      }
    } catch (err) {
      toast(err?.message || 'Failed to load Super Admin overview.', 'error');
    } finally {
      setLoading(false);
    }
  }, [isSuper, toast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  if (!isSuper) return null;

  const handleToggleMfa = async (enable) => {
    try {
      const res = await toggleSuperAdminMfa(enable);
      if (res && res.ok) {
        toast(res.message || 'MFA setting updated.', 'success');
        setMfaSecretReveal(res.mfaSecret || '');
        await loadOverview();
      } else {
        toast(res?.error || 'Failed to update MFA.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error updating MFA.', 'error');
    }
  };

  const handleSaveOwner = async (e) => {
    e.preventDefault();
    if (savingOwner) return;
    if (!ownerForm.name.trim()) {
      toast('Owner name is required.', 'warning');
      return;
    }
    const cleanPhone = ownerForm.phone.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length < 10) {
      toast('Please enter a valid 10-digit mobile number for the Owner.', 'warning');
      return;
    }
    setSavingOwner(true);
    try {
      const res = await editSuperAdminOwner({
        userKey: data.owner?.user_key || '',
        name: ownerForm.name.trim(),
        phone: cleanPhone,
        password: ownerForm.password.trim() || undefined
      });
      if (res && res.ok) {
        toast(res.message || 'Owner profile updated.', 'success');
        setOwnerForm(prev => ({ ...prev, password: '' }));
        await loadOverview();
      } else {
        toast(res?.error || 'Failed to update Owner profile.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error updating Owner profile.', 'error');
    } finally {
      setSavingOwner(false);
    }
  };

  const handleDeleteSettings = async () => {
    if (deletingSettings) return;
    if (!window.confirm('Reset all dashboard settings (Attendance Rules, RBAC overrides, and local UI cache) to defaults? Operational database records (employees, attendance, punches) will NOT be deleted.')) {
      return;
    }
    setDeletingSettings(true);
    try {
      const res = await deleteSuperAdminSettings();
      if (res && res.ok) {
        try {
          Object.keys(localStorage).forEach(k => {
            if (k.startsWith('yash_attendance_rules') || k === 'yashAttSuite.rbacConfig' || k === 'yashAttSuite.managerScopes') {
              localStorage.removeItem(k);
            }
          });
        } catch {}
        if (loadOrgRules) await loadOrgRules('yashhonda');
        toast(res.message || 'Dashboard settings reset to defaults.', 'success');
        await loadOverview();
      } else {
        toast(res?.error || 'Failed to reset settings.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error resetting settings.', 'error');
    } finally {
      setDeletingSettings(false);
    }
  };

  const handleFactoryReset = async (e) => {
    e.preventDefault();
    if (resetting) return;
    if (resetConfirmText.trim() !== 'RESET ALL DATA') {
      toast('Please type RESET ALL DATA to confirm.', 'warning');
      return;
    }

    setResetting(true);
    try {
      const res = await factoryResetAllData(resetConfirmText.trim());
      if (res && res.ok) {
        toast(res.message || 'All operational data erased and settings reset to default.', 'success');
        setShowResetModal(false);
        setResetConfirmText('');
        await loadOverview();
        if (reloadFromCloud) await reloadFromCloud();
        if (reloadShifts) await reloadShifts();
        if (reloadDefinedDeptsAndDesigs) await reloadDefinedDeptsAndDesigs();
      } else {
        toast(res?.error || 'Factory reset failed.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error during factory reset.', 'error');
    } finally {
      setResetting(false);
    }
  };

  const mfaEnabled = Boolean(data.profile?.mfa_enabled);

  return (
    <div id="admin-pane-super-admin" className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5">
      {/* Top Console Header */}
      <div
        className="p-5 rounded-2xl shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA', borderTop: '4px solid #DC2626' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center text-lg shadow-xs shrink-0"
            style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
          >
            <i className="fa-solid fa-crown" aria-hidden="true"></i>
          </div>
          <div>
            <h2 className="text-base font-black" style={{ color: '#0F172A' }}>
              Platform Owner Console ({data.profile?.name || currentUser?.name})
            </h2>
            <p className="text-xs" style={{ color: '#475569' }}>
              SUPER_ADMIN Governance &bull; Discreet Platform Access
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleToggleMfa(!mfaEnabled)}
            className="px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 shadow-xs hover:opacity-90"
            style={
              mfaEnabled
                ? { backgroundColor: '#ECFDF5', color: '#047857', border: '1.5px solid #6EE7B7' }
                : { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1.5px solid #B91C1C' }
            }
          >
            <i className="fa-solid fa-shield-halved" aria-hidden="true"></i>
            <span>{mfaEnabled ? 'TOTP MFA Enabled (Disable)' : 'Enable TOTP MFA'}</span>
          </button>
          <button
            type="button"
            onClick={loadOverview}
            title="Refresh Super Admin overview"
            aria-label="Refresh Super Admin overview"
            className="px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 shadow-xs hover:opacity-90"
            style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1.5px solid #FECACA' }}
          >
            <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''}`} style={{ color: '#DC2626' }} aria-hidden="true"></i>
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* One-time MFA Secret Banner */}
      {mfaSecretReveal && (
        <div
          className="p-4 rounded-2xl text-xs space-y-1.5"
          style={{ backgroundColor: '#FFFBEB', border: '1.5px solid #FCD34D', color: '#78350F' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold flex items-center gap-1.5" style={{ color: '#78350F' }}>
              <i className="fa-solid fa-key" style={{ color: '#B45309' }} aria-hidden="true"></i>
              <span>Save Your One-Time TOTP MFA Secret (Hex):</span>
            </div>
            <button
              type="button"
              onClick={() => setMfaSecretReveal('')}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer hover:opacity-90"
              style={{ backgroundColor: '#FEF3C7', color: '#92400E', border: '1px solid #F59E0B' }}
            >
              Hide
            </button>
          </div>
          <div className="font-mono font-black select-all text-sm break-all" style={{ color: '#451A03' }}>
            {mfaSecretReveal}
          </div>
        </div>
      )}

      {/* Organizations & Business Admins */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div
          className="p-4 rounded-2xl shadow-xs space-y-3"
          style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
        >
          <h3 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5" style={{ color: '#991B1B' }}>
            <i className="fa-solid fa-building" style={{ color: '#DC2626' }} aria-hidden="true"></i>
            <span>Organizations ({data.organizations.length})</span>
          </h3>
          <div className="space-y-2">
            {data.organizations.length === 0 ? (
              <div className="text-xs py-2" style={{ color: '#64748B' }}>No organizations found.</div>
            ) : (
              data.organizations.map(o => (
                <div
                  key={o.org_key}
                  className="p-2.5 rounded-xl flex items-center justify-between text-xs"
                  style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA' }}
                >
                  <span className="font-bold" style={{ color: '#0F172A' }}>{o.label}</span>
                  <span className="font-mono font-semibold" style={{ color: '#B91C1C' }}>{o.org_key}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div
          className="p-4 rounded-2xl shadow-xs space-y-3"
          style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
        >
          <h3 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5" style={{ color: '#991B1B' }}>
            <i className="fa-solid fa-user-shield" style={{ color: '#DC2626' }} aria-hidden="true"></i>
            <span>Business Administrators ({data.admins.length})</span>
          </h3>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {data.admins.length === 0 ? (
              <div className="text-xs py-2" style={{ color: '#64748B' }}>No administrators found.</div>
            ) : (
              data.admins.map(a => (
                <div
                  key={a.user_key}
                  className="p-2.5 rounded-xl flex items-center justify-between text-xs"
                  style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA' }}
                >
                  <div>
                    <div className="font-bold" style={{ color: '#0F172A' }}>{a.name}</div>
                    <div className="text-[11px] font-mono" style={{ color: '#475569' }}>{a.org_key} &bull; {a.phone}</div>
                  </div>
                  <span
                    className="px-2 py-0.5 rounded text-[10px] font-bold"
                    style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                  >
                    {a.role_key || a.role}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Audit Logs */}
      <div
        className="p-4 rounded-2xl shadow-xs space-y-3"
        style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
      >
        <h3 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5" style={{ color: '#991B1B' }}>
          <i className="fa-solid fa-clock-rotate-left" style={{ color: '#DC2626' }} aria-hidden="true"></i>
          <span>Recent System Audit Logs ({data.auditLogs.length})</span>
        </h3>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead style={{ backgroundColor: '#FEF2F2', color: '#991B1B' }} className="text-[10px] uppercase font-bold">
              <tr>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Actor</th>
                <th className="py-2 px-3">Target</th>
                <th className="py-2 px-3">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-red-100">
              {data.auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-4 px-3 text-center" style={{ color: '#64748B' }}>
                    No audit logs recorded yet.
                  </td>
                </tr>
              ) : (
                data.auditLogs.map(l => (
                  <tr key={l.id}>
                    <td className="py-2 px-3 font-mono font-bold" style={{ color: '#0F172A' }}>{l.action}</td>
                    <td className="py-2 px-3" style={{ color: '#334155' }}>{l.actor}</td>
                    <td className="py-2 px-3 font-mono" style={{ color: '#475569' }}>{l.target_key}</td>
                    <td className="py-2 px-3 font-mono text-[11px]" style={{ color: '#475569' }}>
                      {new Date(l.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Yash Honda Owner Profile (SUPER_ADMIN Only) */}
      <form
        onSubmit={handleSaveOwner}
        className="p-5 rounded-2xl shadow-xs space-y-3"
        style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black flex items-center gap-2" style={{ color: '#0F172A' }}>
              <i className="fa-solid fa-user-tie" style={{ color: '#DC2626' }} aria-hidden="true"></i>
              <span>Yash Honda Owner Profile</span>
            </h3>
            <p className="text-xs" style={{ color: '#64748B' }}>
              Replace or update the demo owner with the real Yash Honda Owner credentials.
            </p>
          </div>
          <button
            type="submit"
            disabled={savingOwner}
            className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
          >
            {savingOwner ? 'Saving...' : 'Save Owner Profile'}
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: '#334155' }}>Owner Full Name</label>
            <input
              type="text"
              value={ownerForm.name}
              onChange={(e) => setOwnerForm(prev => ({ ...prev, name: e.target.value }))}
              placeholder="Real Owner Name"
              className="w-full px-3 py-2 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: '#334155' }}>Owner Mobile (10 digits)</label>
            <input
              type="text"
              value={ownerForm.phone}
              onChange={(e) => setOwnerForm(prev => ({ ...prev, phone: e.target.value }))}
              placeholder="98XXXXXXXX"
              className="w-full px-3 py-2 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1" style={{ color: '#334155' }}>New Password (Optional)</label>
            <input
              type="password"
              value={ownerForm.password}
              onChange={(e) => setOwnerForm(prev => ({ ...prev, password: e.target.value }))}
              placeholder="Leave blank to keep current"
              className="w-full px-3 py-2 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
            />
          </div>
        </div>
      </form>

      {/* Delete Settings (Dashboard Only — Preserves Database Operational Data) */}
      <div
        className="p-5 rounded-2xl shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{ backgroundColor: '#FFFBEB', border: '1.5px solid #FDE68A', borderLeft: '5px solid #D97706' }}
      >
        <div className="space-y-1">
          <h3 className="text-sm font-black flex items-center gap-2" style={{ color: '#92400E' }}>
            <i className="fa-solid fa-sliders" style={{ color: '#D97706' }} aria-hidden="true"></i>
            <span>Delete Settings &mdash; Reset Dashboard Configuration</span>
          </h3>
          <p className="text-xs" style={{ color: '#78350F' }}>
            Resets dashboard settings (Attendance Rules, RBAC overrides, and local UI cache) to factory defaults without deleting employees, punches, or attendance data from the database.
          </p>
        </div>
        <button
          type="button"
          disabled={deletingSettings}
          onClick={handleDeleteSettings}
          className="px-4 py-2.5 rounded-xl text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-2 shrink-0 shadow-xs hover:opacity-95 disabled:opacity-50"
          style={{ backgroundColor: '#D97706', color: '#FFFFFF', border: '1px solid #B45309' }}
        >
          <i className="fa-solid fa-rotate-left" aria-hidden="true"></i>
          <span>{deletingSettings ? 'Resetting...' : 'Delete Settings'}</span>
        </button>
      </div>

      {/* Factory Reset / Erase Whole Data (SUPER_ADMIN Only) */}
      <div
        className="p-5 rounded-2xl shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{ backgroundColor: '#FFF5F5', border: '1.5px solid #FCA5A5', borderLeft: '5px solid #DC2626' }}
      >
        <div className="space-y-1">
          <h3 className="text-sm font-black flex items-center gap-2" style={{ color: '#991B1B' }}>
            <i className="fa-solid fa-triangle-exclamation" style={{ color: '#DC2626' }} aria-hidden="true"></i>
            <span>Factory Reset &mdash; Erase Whole Data</span>
          </h3>
          <p className="text-xs" style={{ color: '#7F1D1D' }}>
            Erases all employees, attendance records, punches, devices, holidays, non-default shifts, custom groups/RBAC, and Admin/Manager/Employee accounts, restoring default settings while keeping Super Admin &amp; Owner login active.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setResetConfirmText('');
            setShowResetModal(true);
          }}
          className="px-4 py-2.5 rounded-xl text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-2 shrink-0 shadow-xs hover:opacity-95"
          style={{ backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }}
        >
          <i className="fa-solid fa-trash-can" aria-hidden="true"></i>
          <span>Erase Whole Data</span>
        </button>
      </div>

      {/* Factory Reset Confirmation Modal */}
      {showResetModal && (
        <div
          style={{ zIndex: 9999 }}
          className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
          onClick={() => !resetting && setShowResetModal(false)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-red-200 border-t-4 border-t-red-600 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: '#FEE2E2', color: '#DC2626', border: '1px solid #FCA5A5' }}
                >
                  <i className="fa-solid fa-triangle-exclamation text-base"></i>
                </div>
                <div>
                  <h4 className="text-sm font-extrabold" style={{ color: '#0F172A' }}>
                    Confirm Factory Reset
                  </h4>
                  <p className="text-xs mt-1" style={{ color: '#475569' }}>
                    This will permanently erase all operational data and restore default settings. Super Admin &amp; Owner accounts will remain active.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={resetting}
                onClick={() => setShowResetModal(false)}
                className="w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer"
                style={{ backgroundColor: '#FEF2F2', color: '#B91C1C' }}
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            <form onSubmit={handleFactoryReset} className="space-y-3">
              <div>
                <label className="block text-xs font-bold mb-1" style={{ color: '#334155' }}>
                  Type <span className="font-mono font-black" style={{ color: '#DC2626' }}>RESET ALL DATA</span> to confirm:
                </label>
                <input
                  type="text"
                  autoFocus
                  value={resetConfirmText}
                  onChange={(e) => setResetConfirmText(e.target.value)}
                  placeholder="RESET ALL DATA"
                  className="w-full px-3 py-2 rounded-xl border border-red-200 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-red-500"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-red-100">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => setShowResetModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold cursor-pointer"
                  style={{ backgroundColor: '#FFFFFF', color: '#475569' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetting || resetConfirmText.trim() !== 'RESET ALL DATA'}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                >
                  {resetting ? 'Erasing All Data...' : 'Confirm Factory Reset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
