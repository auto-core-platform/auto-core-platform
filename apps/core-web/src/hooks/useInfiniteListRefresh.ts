import { QueryClientContext } from '@tanstack/react-query'
import type { QueryKey } from '@tanstack/react-query'
import { useCallback, useContext, useRef, useState, useSyncExternalStore } from 'react'
import { isListAuthBlocked } from '@/api/cursor-recovery'
import {
  handshakeBeforeExplicitListRefresh,
  isScopeContextQuarantined,
  isScopeHandshakeBlocking,
  isScopeExplicitRefreshRequired,
  listQueryKeyForCurrentDigest,
  subscribeScopeContextClient,
} from '@/auth/scope-context-client'
import { refreshInfiniteList } from '@/lib/infinite-list-query'

/** Without a `queryKey` (a DataTable in offset mode) the list never needs a refresh. */
export function useInfiniteListRefresh(queryKey: QueryKey | undefined) {
  const queryClient = useContext(QueryClientContext)
  // Counted, so a refresh superseded by a newer one cannot unlock the list while the newer one still runs.
  const [running, setRunning] = useState(0)
  const needsRefresh = useSyncExternalStore(
    (onStoreChange) => {
      const stopScope = subscribeScopeContextClient(onStoreChange)
      // A list page builds its query while it renders; that 'added' event must not update this component then.
      // A new query holds no data and is not invalidated, and a pending scope change is read on the next render.
      const stopQuery =
        queryClient?.getQueryCache().subscribe((event) => {
          if (event.type !== 'added') onStoreChange()
        }) ?? (() => undefined)
      return () => {
        stopScope()
        stopQuery()
      }
    },
    () => {
      if (queryKey !== undefined && isListAuthBlocked(queryKey)) return false
      // A list without any scope shows its own error with retry: no second button.
      if (isScopeHandshakeBlocking()) return false
      if (isScopeExplicitRefreshRequired()) return true
      if (queryClient === undefined || queryKey === undefined) return false
      const query = queryClient.getQueryCache().find({ queryKey, exact: true })
      if (query?.state.isInvalidated === true) return true
      // Lifecycle quarantine hides rows immediately; the handshake may still be in flight.
      return isScopeContextQuarantined() && query?.state.data !== undefined
    },
    () => false,
  )

  const refresh = useCallback(
    async (options?: { withCount?: boolean }) => {
      if (!queryClient || queryKey === undefined) return
      const target = listQueryKeyForCurrentDigest(queryKey)
      if (isListAuthBlocked(target)) return
      setRunning((count) => count + 1)
      try {
        await refreshInfiniteList(queryClient, target, options)
        // query-core hands new data to observers in a timeout(0); unlocking before that lets the load-ahead fetch
        // the next page of the chain that was just replaced.
        await new Promise((resolve) => setTimeout(resolve, 0))
      } finally {
        setRunning((count) => count - 1)
      }
    },
    [queryClient, queryKey],
  )

  // "Liste aktualisieren": handshake first while quarantined, then reload. Busy from the click, so a second click
  // cannot start a newer handshake that supersedes this one.
  const explicitInFlight = useRef(false)
  const refreshExplicitly = useCallback(async () => {
    if (explicitInFlight.current) return
    explicitInFlight.current = true
    setRunning((count) => count + 1)
    try {
      if (await handshakeBeforeExplicitListRefresh()) await refresh()
    } finally {
      explicitInFlight.current = false
      setRunning((count) => count - 1)
    }
  }, [refresh])

  return { needsRefresh, refresh, refreshExplicitly, isRefreshing: running > 0 }
}
