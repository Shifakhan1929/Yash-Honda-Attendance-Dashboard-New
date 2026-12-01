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
      <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-red-200 dark:border-slate-700 border-t-4 border-t-red-600 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-red-600 text-white flex items-center justify-center text-lg shadow-xs shrink-0">
            <i className="fa-solid fa-crown" aria-hidden="true"></i>
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Platform Owner Console ({data.profile?.name || currentUser?.name})
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              SUPER_ADMIN Governance &bull; Discreet Platform Access
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleToggleMfa(!data.profile?.mfa_enabled)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer inline-flex items-center gap-1.5 shadow-xs ${
              data.profile?.mfa_enabled
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100 dark:hover:bg-emerald-900/70'
                : 'bg-red-600 text-white border-red-600 hover:bg-red-700'
            }`}
          >
            <i className="fa-solid fa-shield-halved" aria-hidden="true"></i>
            <span>{data.profile?.mfa_enabled ? 'TOTP MFA Enabled (Disable)' : 'Enable TOTP MFA'}</span>
          </button>
          <button
            type="button"
            onClick={loadOverview}
            title="Refresh Super Admin overview"
            aria-label="Refresh Super Admin overview"
            className="px-3 py-2 rounded-xl border border-red-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-100 hover:bg-red-50 dark:hover:bg-slate-700 text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 shadow-xs"
          >
            <i className={`fa-solid fa-rotate ${loading ? 'fa-spin text-red-600 dark:text-red-400' : ''}`} aria-hidden="true"></i>
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {mfaSecretReveal && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-xs text-amber-950 dark:text-amber-100 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold flex items-center gap-1.5">
              <i className="fa-solid fa-key" aria-hidden="true"></i>
              <span>Save Your One-Time TOTP MFA Secret (Hex):</span>
            </div>
            <button
              type="button"
              onClick={() => setMfaSecretReveal('')}
              className="px-2 py-0.5 rounded-lg border border-amber-400/70 text-amber-900 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-[11px] font-bold cursor-pointer"
            >
              Hide
            </button>
          </div>
          <div className="font-mono font-black select-all text-sm break-all">{mfaSecretReveal}</div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 dark:border-slate-700 shadow-xs space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-red-900 dark:text-red-300 flex items-center gap-1.5">
            <i className="fa-solid fa-building" aria-hidden="true"></i>
            <span>Organizations ({data.organizations.length})</span>
          </h3>
          <div className="space-y-2">
            {data.organizations.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-2">No organizations found.</div>
            ) : (
              data.organizations.map(o => (
                <div key={o.org_key} className="p-2.5 rounded-xl bg-red-50/70 dark:bg-slate-800/80 border border-red-200 dark:border-slate-700 flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-900 dark:text-white">{o.label}</span>
                  <span className="font-mono font-semibold text-red-700 dark:text-red-300">{o.org_key}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 dark:border-slate-700 shadow-xs space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-red-900 dark:text-red-300 flex items-center gap-1.5">
            <i className="fa-solid fa-user-shield" aria-hidden="true"></i>
            <span>Business Administrators ({data.admins.length})</span>
          </h3>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {data.admins.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-2">No administrators found.</div>
            ) : (
              data.admins.map(a => (
                <div key={a.user_key} className="p-2.5 rounded-xl bg-red-50/70 dark:bg-slate-800/80 border border-red-200 dark:border-slate-700 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{a.name}</div>
                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">{a.org_key} &bull; {a.phone}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold">{a.role_key || a.role}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 dark:border-slate-700 shadow-xs space-y-3">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-red-900 dark:text-red-300 flex items-center gap-1.5">
          <i className="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>
          <span>Recent System Audit Logs ({data.auditLogs.length})</span>
        </h3>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-red-50 dark:bg-slate-800 text-[10px] uppercase font-bold text-red-900 dark:text-slate-200">
              <tr>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Actor</th>
                <th className="py-2 px-3">Target</th>
                <th className="py-2 px-3">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-red-100 dark:divide-slate-800">
              {data.auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-4 px-3 text-center text-slate-500 dark:text-slate-400">
                    No audit logs recorded yet.
                  </td>
                </tr>
              ) : (
                data.auditLogs.map(l => (
                  <tr key={l.id}>
                    <td className="py-2 px-3 font-mono font-bold text-slate-900 dark:text-white">{l.action}</td>
                    <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{l.actor}</td>
                    <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-300">{l.target_key}</td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">{new Date(l.created_at).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
