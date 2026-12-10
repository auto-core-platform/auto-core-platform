import * as React from 'react'

import { useAdminSites } from '@/api/site-admin'

import type { SiteOption } from './site-checkbox-list'

/** Active sites an OWNER/ADMIN can assign; works without an own site membership (unlike GET /api/sites). */
export function useAssignableSites() {
  const query = useAdminSites(true)
  const sites = React.useMemo<SiteOption[]>(
    () => (query.data ?? []).filter((site) => site.is_active).map((site) => ({ id: site.id, name: site.name })),
    [query.data],
  )
  return { sites, error: query.error, isLoading: query.isLoading }
}
