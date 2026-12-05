import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { getApiErrorBody } from '@/api/api-error'
import { useAuthSession } from '@/api/auth-session'
import { useSetActiveSite } from '@/api/sites'
import { resolveTyreSetCode, type TyreSetResolveResult } from '@/api/tyre-storage'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export type TyreLabelOpenState =
  | { kind: 'idle' }
  | { kind: 'resolving' }
  | { kind: 'error'; reason: 'notFound' | 'ambiguous' | 'failed' }
  | { kind: 'switchSite'; target: TyreSetResolveResult }

function errorReason(error: unknown): 'notFound' | 'ambiguous' | 'failed' {
  const code = getApiErrorBody(error)?.code
  if (code === 'TYRE_SET_NOT_FOUND') return 'notFound'
  if (code === 'TYRE_SET_CODE_AMBIGUOUS') return 'ambiguous'
  return 'failed'
}

/**
 * Resolves scanned or typed label text through the API and opens the set by the app's own route.
 * The decoded text is only ever sent as the `code` query value, never navigated to or fetched.
 */
export function useTyreLabelOpen(onOpened: () => void) {
  const navigate = useNavigate()
  const activeSiteId = useAuthSession().data?.activeSiteId ?? null
  const setActiveSite = useSetActiveSite()
  const [state, setState] = useState<TyreLabelOpenState>({ kind: 'idle' })

  const openSet = useCallback(
    (id: string) => {
      navigate(APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', id))
      onOpened()
    },
    [navigate, onOpened],
  )

  const open = useCallback(
    async (text: string) => {
      setState({ kind: 'resolving' })
      try {
        const target = await resolveTyreSetCode(text)
        if (activeSiteId && target.siteId !== activeSiteId) {
          setState({ kind: 'switchSite', target })
          return
        }
        setState({ kind: 'idle' })
        openSet(target.id)
      } catch (error) {
        setState({ kind: 'error', reason: errorReason(error) })
      }
    },
    [activeSiteId, openSet],
  )

  const confirmSwitch = useCallback(async () => {
    if (state.kind !== 'switchSite') return
    const { target } = state
    try {
      await setActiveSite.mutateAsync(target.siteId)
      setState({ kind: 'idle' })
      openSet(target.id)
    } catch {
      setState({ kind: 'error', reason: 'failed' })
    }
  }, [openSet, setActiveSite, state])

  const reset = useCallback(() => setState({ kind: 'idle' }), [])

  return { state, open, confirmSwitch, reset, isSwitching: setActiveSite.isPending }
}
