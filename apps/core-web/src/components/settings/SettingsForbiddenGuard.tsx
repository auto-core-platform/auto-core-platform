import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { NoAccessState } from '@/access/NoAccessState'
import { getErrorStatus } from '@/lib/error-utils'

/**
 * A settings list whose load is answered 403 must say "no access", never render as an empty list.
 * Watches the active queries of the section it wraps; the first 403 swaps the section for the no-access state
 * and keeps it there (unmounting the list would otherwise deactivate the failed query and flip the state back).
 */
export function SettingsForbiddenGuard({ children }: { children: React.ReactNode }) {
  const cache = useQueryClient().getQueryCache()
  const [forbidden, setForbidden] = React.useState(false)
  React.useEffect(() => {
    const check = () => {
      if (cache.findAll({ type: 'active', predicate: (query) => getErrorStatus(query.state.error) === 403 }).length > 0) setForbidden(true)
    }
    check()
    return cache.subscribe(check)
  }, [cache])
  return forbidden ? <NoAccessState /> : <>{children}</>
}
