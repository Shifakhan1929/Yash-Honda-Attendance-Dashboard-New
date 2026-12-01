// Centralized TanStack Query client & cache key registry
// Configured for instant tab switching, minimal redundant API calls, and WebSocket invalidation.

import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,       // 1 minute default freshness
      gcTime: 10 * 60 * 1000,     // 10 minutes inactive cache retention
      refetchOnWindowFocus: false,
      retry: 1
    }
  }
});

export const QUERY_KEYS = {
  orgState: (orgKey = 'yashhonda') => ['orgState', String(orgKey || 'yashhonda').toLowerCase()],
  shifts: (orgKey = 'yashhonda') => ['shifts', String(orgKey || 'yashhonda').toLowerCase()],
  branches: (orgKey = 'yashhonda') => ['branches', String(orgKey || 'yashhonda').toLowerCase()],
  devices: (orgKey = 'yashhonda') => ['devices', String(orgKey || 'yashhonda').toLowerCase()],
  userGroups: (orgKey = 'yashhonda') => ['userGroups', String(orgKey || 'yashhonda').toLowerCase()],
  leaves: (orgKey = 'yashhonda') => ['leaves', String(orgKey || 'yashhonda').toLowerCase()],
  regularizations: (orgKey = 'yashhonda') => ['regularizations', String(orgKey || 'yashhonda').toLowerCase()]
};
