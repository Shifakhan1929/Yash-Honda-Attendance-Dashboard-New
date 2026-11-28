// Discreet Platform Super Admin Console (visible ONLY to authenticated SUPER_ADMIN)

import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { fetchSuperAdminOverview, toggleSuperAdminMfa } from '../../api/apiClient';

export default function SuperAdminTab() {
  const { currentUser } = useAuth();
  const { toast } = useModal();

  const [data, setData] = useState({ profile: null, organizations: [], admins: [], auditLogs: [] });
  const [loading, setLoading] = useState(true);
  const [mfaSecretReveal, setMfaSecretReveal] = useState('');

  const isSuper = String(currentUser?.role || '').trim().toUpperCase() === 'SUPER_ADMIN';

  const loadOverview = useCallback(async () => {
    if (!isSuper) return;
    setLoading(true);
    try {
      const res = await fetchSuperAdminOverview();
      if (res && res.ok) {
        setData({
          profile: res.profile || null,
          organizations: res.organizations || [],
          admins: res.admins || [],
          auditLogs: res.auditLogs || []
        });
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

  return (
    <div id="admin-pane-super-admin" className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5">
      <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-red-200 border-t-4 border-t-red-600 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-red-600 text-white flex items-center justify-center text-lg">
            <i className="fa-solid fa-crown"></i>
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Platform Owner Console ({data.profile?.name || currentUser?.name})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              SUPER_ADMIN Governance &bull; Discreet Platform Access
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleToggleMfa(!data.profile?.mfa_enabled)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
              data.profile?.mfa_enabled
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                : 'bg-red-600 text-white border-red-600 hover:bg-red-700'
            }`}
          >
            <i className="fa-solid fa-shield-halved mr-1.5"></i>
            {data.profile?.mfa_enabled ? 'TOTP MFA Enabled (Disable)' : 'Enable TOTP MFA'}
          </button>
          <button
            type="button"
            onClick={loadOverview}
            className="p-2 rounded-xl border border-red-200 text-slate-600 hover:bg-red-50 text-xs cursor-pointer"
          >
            <i className={`fa-solid fa-rotate ${loading ? 'fa-spin text-red-600' : ''}`}></i>
          </button>
        </div>
      </div>

      {mfaSecretReveal && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-1">
          <div className="font-bold">Save Your One-Time TOTP MFA Secret (Hex):</div>
          <div className="font-mono font-black select-all">{mfaSecretReveal}</div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 shadow-xs space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-red-900 dark:text-slate-200">
            Organizations ({data.organizations.length})
          </h3>
          <div className="space-y-2">
            {data.organizations.map(o => (
              <div key={o.org_key} className="p-2.5 rounded-xl bg-red-50/40 border border-red-100 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900 dark:text-white">{o.label}</span>
                <span className="font-mono text-red-700">{o.org_key}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 shadow-xs space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-red-900 dark:text-slate-200">
            Business Administrators ({data.admins.length})
          </h3>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {data.admins.map(a => (
              <div key={a.user_key} className="p-2.5 rounded-xl bg-red-50/40 border border-red-100 flex items-center justify-between text-xs">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">{a.name}</div>
                  <div className="text-[10.5px] font-mono text-slate-500">{a.org_key} &bull; {a.phone}</div>
                </div>
                <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold">{a.role_key || a.role}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 shadow-xs space-y-3">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-red-900 dark:text-slate-200">
          Recent System Audit Logs ({data.auditLogs.length})
        </h3>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-red-50/80 text-[10px] uppercase font-bold text-red-900">
              <tr>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Actor</th>
                <th className="py-2 px-3">Target</th>
                <th className="py-2 px-3">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-red-100">
              {data.auditLogs.map(l => (
                <tr key={l.id}>
                  <td className="py-2 px-3 font-mono font-bold text-slate-800 dark:text-slate-200">{l.action}</td>
                  <td className="py-2 px-3">{l.actor}</td>
                  <td className="py-2 px-3 font-mono text-slate-500">{l.target_key}</td>
                  <td className="py-2 px-3 font-mono text-[10.5px] text-slate-400">{new Date(l.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
