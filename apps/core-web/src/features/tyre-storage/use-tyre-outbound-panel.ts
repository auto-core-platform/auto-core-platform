import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useTyreOutboundChange, useTyreOutboundState } from '@/api/tyre-outbound'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'

/** State, change handler and Cmd+K links (`?action=<id>`) of the outgoing-set panel of one order (AUT-2440). */
export function useTyreOutboundPanel(orderId: string) {
  const { t } = useTranslation('inventory')
  const state = useTyreOutboundState(orderId, true)
  const change = useTyreOutboundChange(orderId)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const current = state.data

  const run = useCallback(
    (tyreSetId: string | null) =>
      change.mutate(tyreSetId, {
        onSuccess: () => toast.success(tyreSetId === null ? t('tyreStorage.outbound.removed') : t('tyreStorage.outbound.saved')),
        onError: (error) => toast.error(getErrorMessage(error, t('tyreStorage.outbound.failed'))),
      }),
    [change, t],
  )
  const dispatch = useCallback(
    (actionId: string) => {
      if (actionId === ENTITY_ACTION_IDS.tyreSetOutboundAssign) {
        triggerRef.current?.focus()
        return true
      }
      if (actionId !== ENTITY_ACTION_IDS.tyreSetOutboundRemove) return false
      if (!current) return false
      if (current.set) run(null)
      return true
    },
    [current, run],
  )
  useActionParamDispatch(dispatch)
  return { current, loadFailed: state.isError, pending: change.isPending, run, triggerRef }
}
