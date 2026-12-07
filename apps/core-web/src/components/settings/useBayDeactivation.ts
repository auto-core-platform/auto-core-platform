import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type Bay, fetchBayDeactivationImpact } from '@/api/bays'
import { getErrorMessage } from '@/lib/error-utils'

import type { BayDeactivationRequest } from './BayDeactivationDialog'

type RunUpdate = (
  id: string,
  data: { isActive: boolean },
  successMessage: string,
  fallbackMessage: string,
) => Promise<void>

/** AUT-2136: asks for confirmation before deactivating a bay that still has open orders. */
export function useBayDeactivation(runUpdate: RunUpdate) {
  const { t } = useTranslation('settings')
  const [request, setRequest] = React.useState<BayDeactivationRequest | null>(null)

  const deactivate = React.useCallback(
    (id: string) =>
      runUpdate(id, { isActive: false }, t('bays.toast.deactivated'), t('bays.toast.updateStatusFailed')).catch(
        () => undefined,
      ),
    [runUpdate, t],
  )

  const requestDeactivation = React.useCallback(
    async (bay: Bay) => {
      try {
        const { openOrders } = await fetchBayDeactivationImpact(bay.id)
        if (openOrders > 0) {
          setRequest({ id: bay.id, name: bay.name, openOrders })
          return
        }
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('bays.toast.impactFailed')))
        return
      }
      await deactivate(bay.id)
    },
    [deactivate, t],
  )

  const confirm = React.useCallback(
    (pending: BayDeactivationRequest) => {
      setRequest(null)
      void deactivate(pending.id)
    },
    [deactivate],
  )

  const cancel = React.useCallback(() => setRequest(null), [])

  return { request, requestDeactivation, confirm, cancel }
}
