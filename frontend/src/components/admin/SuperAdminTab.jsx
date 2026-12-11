// Discreet Platform Super Admin Console (visible ONLY to authenticated SUPER_ADMIN)

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useModal } from '../../context/ModalContext';
import { useRules } from '../../context/RulesContext';
import {
  fetchSuperAdminOverview,
  factoryResetAllData,
  deleteSuperAdminSettings,
  editSuperAdminOwner,
  createSuperAdminOrganization
} from '../../api/apiClient';
import ModalPortal from '../common/ModalPortal';

export default function SuperAdminTab() {
  const { currentUser } = useAuth();
  const { reloadFromCloud, reloadShifts, reloadDefinedDeptsAndDesigs } = useOrgStore();
  const { loadOrgRules } = useRules();
  const { toast } = useModal();

  const [data, setData] = useState({ profile: null, owner: null, organizations: [], admins: [], auditLogs: [] });
  const [loading, setLoading] = useState(true);
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetting, setResetting] = useState(false);
  const [deletingSettings, setDeletingSettings] = useState(false);

  // Audit log filter & expand state
  const [showLogFilter, setShowLogFilter] = useState(false);
  const [logSearch, setLogSearch] = useState('');
  const [showAllLogs, setShowAllLogs] = useState(false);

  // Edit Owner state
  const [ownerForm, setOwnerForm] = useState({ name: '', phone: '', password: '' });
  const [savingOwner, setSavingOwner] = useState(false);

  // Add Organization state
  const [showAddOrg, setShowAddOrg] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [addingOrg, setAddingOrg] = useState(false);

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

  const filteredLogs = useMemo(() => {
    const logs = data.auditLogs || [];
    const q = logSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(l =>
      String(l.action || '').toLowerCase().includes(q) ||
      String(l.actor || '').toLowerCase().includes(q) ||
      String(l.target_key || '').toLowerCase().includes(q)
    );
  }, [data.auditLogs, logSearch]);

  if (!isSuper) return null;

  const visibleLogs = showAllLogs ? filteredLogs : filteredLogs.slice(0, 14);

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

  const handleAddOrganization = async (e) => {
    e.preventDefault();
    if (addingOrg) return;
    const cleanName = newOrgName.trim();
    if (cleanName.length < 2) {
      toast('Organization name must be at least 2 characters.', 'warning');
      return;
    }
    setAddingOrg(true);
    try {
      const res = await createSuperAdminOrganization({ label: cleanName });
      if (res && res.ok) {
        toast(res.message || `Organization "${cleanName}" added.`, 'success');
        setNewOrgName('');
        setShowAddOrg(false);
        await loadOverview();
      } else {
        toast(res?.error || 'Failed to add organization.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error adding organization.', 'error');
    } finally {
      setAddingOrg(false);
    }
  };

  const orgList = (data.organizations && data.organizations.length > 0)
    ? data.organizations
    : [{ org_key: 'yashhonda', label: 'Yash Honda' }];

  return (
    <div id="admin-pane-super-admin" className="flex-1 overflow-y-auto p-4 md:p-6" style={{ backgroundColor: '#FFFBFB' }}>
      <style>{`
        #module-admin-panel #admin-pane-super-admin .sa-page-title {
          font-size: 20px !important;
          font-weight: 700 !important;
          line-height: 1.25 !important;
        }
        @media (min-width: 640px) {
          #module-admin-panel #admin-pane-super-admin .sa-page-title {
            font-size: 24px !important;
          }
        }
        #module-admin-panel #admin-pane-super-admin .sa-card-title {
          font-size: 18px !important;
          font-weight: 700 !important;
          line-height: 1.3 !important;
        }
        @media (min-width: 640px) {
          #module-admin-panel #admin-pane-super-admin .sa-card-title {
            font-size: 20px !important;
          }
        }
        #module-admin-panel #admin-pane-super-admin .sa-primary-text,
        #module-admin-panel #admin-pane-super-admin input,
        #module-admin-panel #admin-pane-super-admin td {
          font-size: 16px !important;
          line-height: 1.5 !important;
        }
        #module-admin-panel #admin-pane-super-admin .sa-supporting-text,
        #module-admin-panel #admin-pane-super-admin .sa-time-cell,
        #module-admin-panel #admin-pane-super-admin label,
        #module-admin-panel #admin-pane-super-admin th,
        #module-admin-panel #admin-pane-super-admin .sa-badge,
        #module-admin-panel #admin-pane-super-admin button {
          font-size: 14px !important;
          line-height: 1.45 !important;
        }
        #module-admin-panel #admin-pane-super-admin .sa-btn-prominent {
          font-size: 16px !important;
          line-height: 1.4 !important;
        }
        #module-admin-panel #admin-pane-super-admin .sa-cards-stack {
          display: flex !important;
          flex-direction: column !important;
          gap: 32px !important;
        }
      `}</style>
      <div className="max-w-6xl mx-auto w-full sa-cards-stack pb-12" style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>

        {/* Top Console Header Card */}
        <div
          className="px-5 py-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #FECACA',
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.03)'
          }}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center text-lg shrink-0"
              style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
            >
              <i className="fa-solid fa-crown" aria-hidden="true"></i>
            </div>
            <div className="min-w-0">
              <h2 className="sa-page-title tracking-tight" style={{ color: '#0F172A' }}>
                Platform Owner Console
              </h2>
              <p className="sa-supporting-text font-medium mt-0.5 truncate" style={{ color: '#64748B' }}>
                {data.profile?.name || currentUser?.name || 'Super Admin'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:pr-10 shrink-0">
            <button
              type="button"
              onClick={async () => {
                await loadOverview();
                toast('Super Admin console refreshed.', 'success');
              }}
              title="Refresh Super Admin overview"
              aria-label="Refresh Super Admin overview"
              className="px-4 py-2 rounded-xl font-semibold transition cursor-pointer inline-flex items-center gap-2 hover:bg-slate-50"
              style={{ backgroundColor: '#FFFFFF', color: '#334155', border: '1px solid #E2E8F0' }}
            >
              <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''}`} style={{ color: '#475569' }} aria-hidden="true"></i>
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Organizations Card */}
        <div
          className="p-5 rounded-2xl space-y-4"
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #F1F5F9',
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.03)'
          }}
        >
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0"
                style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FEE2E2' }}
              >
                <i className="fa-solid fa-building" aria-hidden="true"></i>
              </div>
              <h3 className="sa-card-title" style={{ color: '#0F172A' }}>
                Organizations
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowAddOrg(prev => !prev)}
              className="px-4 py-2 rounded-xl font-bold transition cursor-pointer inline-flex items-center gap-2 shrink-0"
              style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
            >
              <i className={`fa-solid ${showAddOrg ? 'fa-xmark' : 'fa-plus'}`} aria-hidden="true"></i>
              <span>{showAddOrg ? 'Cancel' : 'Add Organization'}</span>
            </button>
          </div>

          {showAddOrg && (
            <form onSubmit={handleAddOrganization} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 p-3.5 rounded-xl bg-red-50/40 border border-red-200">
              <input
                type="text"
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="Enter organization name"
                className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 focus:outline-none focus:border-red-500"
                autoFocus
              />
              <button
                type="submit"
                disabled={addingOrg}
                className="px-5 py-2 rounded-xl font-bold cursor-pointer disabled:opacity-50 shrink-0"
                style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
              >
                {addingOrg ? 'Adding...' : 'Save Organization'}
              </button>
            </form>
          )}

          <div className="space-y-2.5">
            {orgList.map((o) => (
              <div
                key={o.org_key}
                className="px-4 py-3 rounded-xl flex items-center justify-between gap-3 flex-wrap"
                style={{ backgroundColor: '#FAFAFA', border: '1px solid #E2E8F0' }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="sa-badge w-8 h-8 rounded-full flex items-center justify-center font-bold shrink-0 uppercase"
                    style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                  >
                    {String(o.label || 'Y').charAt(0)}
                  </span>
                  <span className="sa-primary-text font-bold truncate" style={{ color: '#0F172A' }}>
                    {o.label}
                  </span>
                </div>
                <span className="sa-supporting-text font-mono" style={{ color: '#64748B' }}>
                  {o.org_key}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Recent System Audit Logs Card */}
        <div
          className="p-5 rounded-2xl space-y-3.5"
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #F1F5F9',
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.03)'
          }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0"
                style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FEE2E2' }}
              >
                <i className="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="sa-card-title" style={{ color: '#0F172A' }}>
                    Recent system audit logs
                  </h3>
                  <span
                    className="sa-badge px-2.5 py-0.5 rounded-md font-bold"
                    style={{ backgroundColor: '#F1F5F9', color: '#475569' }}
                  >
                    {filteredLogs.length}
                  </span>
                </div>
                <p className="sa-supporting-text" style={{ color: '#64748B' }}>
                  {filteredLogs.length} events recorded
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowLogFilter(prev => !prev)}
              className="px-3.5 py-2 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1.5 self-start sm:self-auto hover:bg-slate-50 shrink-0"
              style={{ backgroundColor: '#FFFFFF', color: '#475569', border: '1px solid #E2E8F0' }}
            >
              <i className="fa-solid fa-sliders"></i>
              <span>Filter activity</span>
            </button>
          </div>

          {showLogFilter && (
            <div
              className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white focus-within:border-red-400 transition"
              style={{ padding: '0 14px' }}
            >
              <i className="fa-solid fa-magnifying-glass text-slate-400 shrink-0" aria-hidden="true"></i>
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter by action, actor, or target..."
                className="w-full bg-transparent focus:outline-none"
                style={{ border: 'none', boxShadow: 'none', padding: '10px 0', outline: 'none' }}
              />
              {logSearch && (
                <button
                  type="button"
                  onClick={() => setLogSearch('')}
                  aria-label="Clear log filter"
                  className="text-slate-400 hover:text-slate-600 cursor-pointer shrink-0 p-1"
                >
                  <i className="fa-solid fa-xmark" aria-hidden="true"></i>
                </button>
              )}
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-left border-collapse">
              <thead style={{ backgroundColor: '#FEF2F2', color: '#B91C1C' }} className="uppercase font-bold">
                <tr>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Target</th>
                  <th className="py-3 px-4">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 px-4 text-center" style={{ color: '#64748B' }}>
                      No audit logs recorded yet.
                    </td>
                  </tr>
                ) : (
                  visibleLogs.map(l => {
                    const act = String(l.action || '');
                    const actLow = act.toLowerCase();
                    const isDanger = actLow.includes('fail') || actLow.includes('reset') || actLow.includes('delete');
                    const isSuccess = actLow.includes('login') && !actLow.includes('fail');
                    const dotColor = isDanger ? '#DC2626' : isSuccess ? '#16A34A' : '#64748B';

                    return (
                      <tr key={l.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4 font-semibold whitespace-nowrap" style={{ color: isDanger ? '#DC2626' : '#0F172A' }}>
                          <span className="inline-flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }}></span>
                            <span>{act}</span>
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap" style={{ color: '#334155' }}>{l.actor}</td>
                        <td className="py-3 px-4 font-mono whitespace-nowrap" style={{ color: '#475569' }}>{l.target_key}</td>
                        <td className="sa-time-cell py-3 px-4 font-mono whitespace-nowrap" style={{ color: '#64748B' }}>
                          {new Date(l.created_at).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {filteredLogs.length > 0 && (
            <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
              <span className="sa-supporting-text" style={{ color: '#64748B' }}>
                Showing <strong style={{ color: '#0F172A' }}>{visibleLogs.length}</strong> of {filteredLogs.length} events
              </span>
              {filteredLogs.length > 14 && (
                <button
                  type="button"
                  onClick={() => setShowAllLogs(prev => !prev)}
                  className="font-bold cursor-pointer hover:underline"
                  style={{ color: '#DC2626' }}
                >
                  {showAllLogs ? 'Show recent 14' : 'View all logs →'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Yash Honda Owner Profile Card */}
        <form
          onSubmit={handleSaveOwner}
          className="p-5 rounded-2xl space-y-4"
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #F1F5F9',
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.03)'
          }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0"
                style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FEE2E2' }}
              >
                <i className="fa-solid fa-user-tie" aria-hidden="true"></i>
              </div>
              <div className="min-w-0">
                <h3 className="sa-card-title" style={{ color: '#0F172A' }}>
                  Yash Honda owner profile
                </h3>
                <p className="sa-supporting-text" style={{ color: '#64748B' }}>
                  Update the business owner credentials and access details.
                </p>
              </div>
            </div>
            <button
              type="submit"
              disabled={savingOwner}
              className="sa-btn-prominent px-5 py-2.5 rounded-xl font-bold cursor-pointer disabled:opacity-50 self-start sm:self-auto shrink-0"
              style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
            >
              {savingOwner ? 'Saving...' : 'Save owner profile'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block font-semibold mb-1.5" style={{ color: '#334155' }}>
                Owner full name
              </label>
              <input
                type="text"
                value={ownerForm.name}
                onChange={(e) => setOwnerForm(prev => ({ ...prev, name: e.target.value }))}
                placeholder="Real Owner Name"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 focus:outline-none focus:border-red-500"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1.5" style={{ color: '#334155' }}>
                Owner mobile (10 digits)
              </label>
              <input
                type="text"
                value={ownerForm.phone}
                onChange={(e) => setOwnerForm(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="98XXXXXXXX"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 focus:outline-none focus:border-red-500"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1.5" style={{ color: '#334155' }}>
                New password <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                type="password"
                value={ownerForm.password}
                onChange={(e) => setOwnerForm(prev => ({ ...prev, password: e.target.value }))}
                placeholder="Leave blank to keep current"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white font-medium text-slate-900 focus:outline-none focus:border-red-500"
              />
            </div>
          </div>
        </form>

        {/* Reset Dashboard Settings Card */}
        <div
          className="p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A' }}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0 mt-0.5"
              style={{ backgroundColor: '#FEF3C7', color: '#D97706', border: '1px solid #FDE68A' }}
            >
              <i className="fa-solid fa-sliders" aria-hidden="true"></i>
            </div>
            <div className="space-y-1 min-w-0">
              <h3 className="sa-card-title" style={{ color: '#92400E' }}>
                Reset dashboard settings
              </h3>
              <p className="sa-supporting-text" style={{ color: '#78350F' }}>
                Restore Attendance Rules, RBAC overrides, and local interface preferences to their defaults. Employee and attendance records remain untouched.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={deletingSettings}
            onClick={handleDeleteSettings}
            className="sa-btn-prominent px-5 py-2.5 rounded-xl font-bold transition cursor-pointer inline-flex items-center gap-2 shrink-0 hover:bg-amber-50 disabled:opacity-50"
            style={{ backgroundColor: '#FFFFFF', color: '#92400E', border: '1px solid #FCD34D' }}
          >
            <i className="fa-solid fa-rotate-left" aria-hidden="true"></i>
            <span>{deletingSettings ? 'Resetting...' : 'Reset settings'}</span>
          </button>
        </div>

        {/* Factory Reset — Erase All Data Card */}
        <div
          className="p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA' }}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0 mt-0.5"
              style={{ backgroundColor: '#FEE2E2', color: '#DC2626', border: '1px solid #FECACA' }}
            >
              <i className="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
            </div>
            <div className="space-y-1 min-w-0">
              <h3 className="sa-card-title" style={{ color: '#991B1B' }}>
                Factory reset &mdash; erase all data
              </h3>
              <p className="sa-supporting-text" style={{ color: '#7F1D1D' }}>
                Permanently erase employees, attendance, punches, devices, holidays, shifts, custom groups, and administrator accounts. Super Admin and Owner access will remain active.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setResetConfirmText('');
              setShowResetModal(true);
            }}
            className="sa-btn-prominent px-5 py-2.5 rounded-xl font-bold transition cursor-pointer inline-flex items-center gap-2 shrink-0 hover:opacity-95"
            style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
          >
            <i className="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
            <span>Erase all data</span>
          </button>
        </div>
      </div>

      {/* Factory Reset Confirmation Modal */}
      {showResetModal && (
        <ModalPortal>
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

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => setShowResetModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
                  style={{ backgroundColor: '#F1F5F9', color: '#334155' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetting || resetConfirmText.trim() !== 'RESET ALL DATA'}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-45"
                  style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                >
                  {resetting ? 'Erasing All Data...' : 'Confirm & Erase All'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}
