import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchUserGroups } from '../api/apiClient';
import { QUERY_KEYS } from '../lib/queryClient';
import { useAuth } from '../context/AuthContext';
import { useOrgStore } from '../context/OrgStoreContext';
import { buildManagerOptions } from '../utils/managerOptions';

const SOVEREIGN_SET = new Set(['super_admin', 'admin', 'ceo', 'owner']);

/**
 * Loads active users defined in the User Groups "Manager" group for the
 * Reporting Manager selector across Employee Master create/edit modals.
 */
export function useManagerOptions(orgKey, { enabled = true, excludeEmployee = null } = {}) {
  const targetOrg = String(orgKey || 'yashhonda').toLowerCase().trim();
  const { currentUser, provisionedUsers } = useAuth();
  const { allRosterEmployees } = useOrgStore();

  const userRoleLower = String(currentUser?.role || '').trim().toLowerCase();
  const canQueryGroups = SOVEREIGN_SET.has(userRoleLower);

  const { data: userGroupsRes, isLoading, refetch } = useQuery({
    queryKey: QUERY_KEYS.userGroups(targetOrg),
    queryFn: async () => {
      try {
        return await fetchUserGroups(targetOrg);
      } catch {
        return null;
      }
    },
    enabled: Boolean(enabled && canQueryGroups),
    staleTime: 30 * 1000,
    refetchOnMount: 'always',
    retry: false
  });

  useEffect(() => {
    if (enabled && canQueryGroups) {
      refetch();
    }
  }, [enabled, canQueryGroups, targetOrg, refetch]);

  const managerOptions = useMemo(() => {
    return buildManagerOptions({
      userGroupsRes,
      provisionedUsers,
      rosterEmployees: allRosterEmployees,
      excludeEmployee
    });
  }, [userGroupsRes, provisionedUsers, allRosterEmployees, excludeEmployee]);

  return {
    managerOptions,
    isLoading: Boolean(canQueryGroups && isLoading)
  };
}
