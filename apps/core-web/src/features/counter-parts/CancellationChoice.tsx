import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import { getErrorMessage } from '@/lib/error-utils'
import { toast } from 'sonner'
import { useDecideCancellation, type CounterCancellation, type CounterDecision } from '@/api/counter-parts'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  createCounterPartCancelSupplierOrderAction,
  createCounterPartKeepStockAction,
  createCounterPartReturnAction,
} from '@/features/actions/counter-part-actions'
import { CounterActionButton } from './CounterActionButton'
import { useCounterTexts } from './use-counter-texts'

/** A cancelled line whose part was ordered: cancel the supplier order, keep the part, or send it back. */
export function CancellationChoice({ cancellation }: { cancellation: CounterCancellation }) {
  const { t } = useCounterTexts()
  const access = useAccess()
  const decide = useDecideCancellation()
  const { mutate } = decide
  const id = cancellation.purchaseOrderItemId
  const choose = useCallback(
    (decision: CounterDecision) => mutate({ id, decision }, { onError: (error) => toast.error(getErrorMessage(error, t('counterParts.saveFailed'))) }),
    [id, mutate, t],
  )
  const cancelOrder = useCallback(() => choose('CANCEL_ORDER'), [choose])
  const keepStock = useCallback(() => choose('KEEP_STOCK'), [choose])
  const sendBack = useCallback(() => choose('RETURN_TO_VENDOR'), [choose])
  if (!can(access, 'parts.requisition.purchase')) return null

  const arrived = Number(cancellation.receivedQuantity) > 0
  const subject = { id, name: cancellation.partName }
  const reason = arrived ? t('counterParts.alreadyReceived') : null
  const reasonId = `counter-cancel-reason-${cancellation.purchaseOrderItemId}`

  return (
    <div className="space-y-2 rounded-md border border-warning/40 p-3" data-testid="counter-cancellation">
      <p className="font-medium">{t('counterParts.cancelTitle')}</p>
      <p className="break-words text-sm text-muted-foreground">
        {t('counterParts.cancelText', { part: cancellation.partName, number: cancellation.purchaseOrderNumber })}
      </p>
      <div className="flex flex-wrap items-start gap-2">
        {cancellation.sent && !arrived ? (
          // The supplier knows of the order: the request and their answer are recorded in the parts list.
          <Button asChild className="min-h-11">
            <Link to="/purchase-orders/shortages">{t('counterParts.requestCancellation')}</Link>
          </Button>
        ) : (
          <div className="space-y-1">
            <CounterActionButton
              createAction={createCounterPartCancelSupplierOrderAction}
              subject={subject}
              variant="default"
              enabled={!arrived && !decide.isPending}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
              onRun={cancelOrder}
            />
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        )}
        <CounterActionButton createAction={createCounterPartKeepStockAction} subject={subject} enabled={!decide.isPending} onRun={keepStock} />
        <CounterActionButton createAction={createCounterPartReturnAction} subject={subject} enabled={!decide.isPending} onRun={sendBack} />
      </div>
    </div>
  )
}
