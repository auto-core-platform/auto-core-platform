import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { fetchJsonWithAuth } from '@/api/api-error'
import type { AuthSession } from '@/api/auth-session'
import { reportTenantMoved, subscribeTenantContextMismatch } from '@/api/tenant-write-context'
import { resetClientContextAndRescope } from '@/auth/context-switch-reset'
import { firebaseAuth } from '@/lib/firebase'
import { hasUnsavedInput } from '@/lib/unsaved-input'

export type TenantNotice = { kind: 'write' | 'moved'; activeTenantId: string | null }

/**
 * AUT-3221: follows a tenant switch made elsewhere. Without typed input the page reloads for the new tenant at once;
 * otherwise, and after a refused save (AUT-3220), a notice is returned for the dialog.
 */
export function useTenantFollow(shownTenantId: string, shownSiteId: string | null) {
  const queryClient = useQueryClient()
  const [notice, setNotice] = React.useState<TenantNotice | null>(null)
  const following = React.useRef(false)
  /** An open "moved" notice is the user's to answer: a later report must not reload underneath it. */
  const asking = React.useRef(false)

  const follow = React.useCallback(async () => {
    if (following.current) return
    following.current = true
    try {
      // The next requests must carry the claims of the new tenant; a failed refresh is retried by the request itself.
      await firebaseAuth?.currentUser?.getIdToken(true).catch(() => undefined)
      await resetClientContextAndRescope(queryClient, true)
    } finally {
      following.current = false
    }
  }, [queryClient])

  React.useEffect(() => {
    const onMoved = (activeTenantId: string | null) => {
      if (activeTenantId === shownTenantId) {
        asking.current = false
        setNotice(null)
      } else if (!asking.current && !hasUnsavedInput()) void follow()
      else {
        asking.current = true
        setNotice((current) => (current?.kind === 'write' ? current : { kind: 'moved', activeTenantId }))
      }
    }

    /** `CONTEXT_MISMATCH`: read the session again and reload when the page shows another tenant or site. */
    const recheckSession = async () => {
      const session = await fetchJsonWithAuth<AuthSession>('/api/auth/me', 'Failed to fetch auth session')
      if (session.activeTenant.id !== shownTenantId) reportTenantMoved(session.activeTenant.id)
      else if (session.activeSiteId !== shownSiteId && !hasUnsavedInput()) await follow()
    }

    return subscribeTenantContextMismatch((mismatch) => {
      if (mismatch.kind === 'context') void recheckSession().catch(() => undefined)
      else if (mismatch.kind === 'moved') onMoved(mismatch.activeTenantId)
      else setNotice(mismatch)
    })
  }, [follow, shownSiteId, shownTenantId])

  const dismiss = () => {
    asking.current = false
    setNotice(null)
  }

  return { notice, dismiss, follow }
}
