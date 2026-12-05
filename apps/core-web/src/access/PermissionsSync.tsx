import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { removeDomainQueries } from '@/api/query-client'
import { useAccess } from './use-access'

/**
 * Lost or changed access: when the permissions version of the member changes, the cached domain data
 * of the previous authorization is dropped, so no list keeps showing records the member may no longer read.
 */
export function PermissionsSync() {
  const queryClient = useQueryClient()
  const { permissionsVersion } = useAccess()
  const previousVersion = React.useRef<string | null>(null)

  React.useEffect(() => {
    if (!permissionsVersion) return
    if (previousVersion.current && previousVersion.current !== permissionsVersion) {
      removeDomainQueries(queryClient)
    }
    previousVersion.current = permissionsVersion
  }, [permissionsVersion, queryClient])

  return null
}
