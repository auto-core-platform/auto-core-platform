import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthSession } from '@/api/auth-session'
import { invalidateMePermissions, useMePermissionsQuery } from '@/api/me-permissions'
import { removeDomainQueries } from '@/api/query-client'
import { useAccess } from './use-access'

/** The permission answer holds for one site; a session that has moved to another one asks again (AUT-4917). */
function useSiteOfPermissions(): void {
  const queryClient = useQueryClient()
  const sessionSiteId = useAuthSession().data?.activeSiteId
  const answeredSiteId = useMePermissionsQuery().data?.siteId

  React.useEffect(() => {
    if (sessionSiteId === undefined || answeredSiteId === undefined) return
    if (sessionSiteId !== answeredSiteId) void invalidateMePermissions(queryClient)
  }, [sessionSiteId, answeredSiteId, queryClient])
}

/**
 * Lost or changed access: when the permissions version of the member changes, the cached domain data
 * of the previous authorization is dropped, so no list keeps showing records the member may no longer read.
 */
export function PermissionsSync() {
  const queryClient = useQueryClient()
  const { permissionsVersion } = useAccess()
  const previousVersion = React.useRef<string | null>(null)
  useSiteOfPermissions()

  React.useEffect(() => {
    if (!permissionsVersion) return
    if (previousVersion.current && previousVersion.current !== permissionsVersion) {
      removeDomainQueries(queryClient)
    }
    previousVersion.current = permissionsVersion
  }, [permissionsVersion, queryClient])

  return null
}
