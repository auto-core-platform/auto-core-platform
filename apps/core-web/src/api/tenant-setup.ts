import { useQuery } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'

export type TenantSetupStatus = components['schemas']['TenantSetupStatusDto']
export type TenantSetupStepId = keyof TenantSetupStatus['steps']

export const tenantSetupKeys = {
  status: () => ['tenant-setup-status'] as const,
}

/** The one setup list (AUT-3229). Read again on every visit, so finished work shows at once. */
export function useTenantSetupStatus(options: { enabled: boolean }) {
  return useQuery<TenantSetupStatus>({
    queryKey: tenantSetupKeys.status(),
    queryFn: () => fetchJsonWithAuth('/api/tenant-setup/status', 'Failed to load setup status'),
    enabled: options.enabled,
    retry: false,
    staleTime: 0,
    refetchOnMount: 'always',
  })
}
