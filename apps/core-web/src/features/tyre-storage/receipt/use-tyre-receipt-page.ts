import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import type { TyreSet } from '@/api/tyre-storage'
import { canGenerateTyreReceipt, canReadTyreReceipt } from '@/features/actions/action-role-predicates'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createTyreReceiptActions,
  type TyreReceiptActionContext,
  type TyreReceiptActionRecord,
} from '@/features/actions/workshop-command-actions'
import { latestReceiptEvent } from './tyre-receipt-events'
import { useTyreReceipt } from './use-tyre-receipt'
import { useTyreReceiptEnabled } from './use-tyre-receipt-enabled'

/** Receipt state of one set page: the controller, the permissions and the Cmd+K entries (none while the flag is off). */
export function useTyreReceiptPage(tyreSet: TyreSet, access: Access) {
  const { t } = useTranslation('inventory')
  const flagOn = useTyreReceiptEnabled()
  const canGenerate = canGenerateTyreReceipt(access)
  const canRead = canReadTyreReceipt(access)
  const enabled = flagOn && (canGenerate || canRead)
  const controller = useTyreReceipt(tyreSet.id, { canGenerate })
  const latestEvent = useMemo(() => latestReceiptEvent(tyreSet), [tyreSet])
  const latestEventId = latestEvent?.id ?? null
  const latestState = latestEventId ? controller.stateOf(latestEventId) : null
  const frozen = latestState?.frozen ?? false
  const blocked = latestState ? latestState.phase === 'working' || latestState.legalMissing : false

  const definitions = useMemo(() => (enabled ? createTyreReceiptActions(t) : []), [enabled, t])
  const record = useMemo<TyreReceiptActionRecord>(
    () => ({ id: tyreSet.id, eventId: latestEventId, frozen, blocked }),
    [tyreSet.id, latestEventId, frozen, blocked],
  )
  const context = useMemo<TyreReceiptActionContext>(
    () => ({ print: controller.print, sign: controller.openSign }),
    [controller.print, controller.openSign],
  )
  usePublishCurrentRecordActions('tyre_set', record, definitions, context, access, tyreSet.label)

  return { enabled, controller, access, latestEventId }
}

export type TyreReceiptPage = ReturnType<typeof useTyreReceiptPage>
