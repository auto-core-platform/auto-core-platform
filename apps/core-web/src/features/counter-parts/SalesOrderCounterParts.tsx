import { useCallback, useState } from 'react'
import { useCounterDemand, useCounterStatus, type CounterOrderStatus } from '@/api/counter-parts'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createCounterPartOrderAction } from '@/features/actions/counter-part-actions'
import { formatNumber } from '@/lib/format'
import { CancellationChoice } from './CancellationChoice'
import { CounterActionButton } from './CounterActionButton'
import { CounterOrderDialog } from './CounterOrderDialog'
import { PickupContact } from './PickupContact'
import { useCounterTexts } from './use-counter-texts'

function StatusLine({ line }: { line: CounterOrderStatus['lines'][number] }) {
  const { t } = useCounterTexts()
  const ready = Number(line.readyQuantity)
  const missing = Number(line.missingQuantity)
  return (
    <li className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-words font-medium">{line.description}</span>
        {line.state ? <Badge variant="outline">{t(`counterParts.state.${line.state}`)}</Badge> : null}
      </div>
      {line.state !== 'COLLECTED' && (
        <div className="text-sm text-muted-foreground">
          {ready > 0 ? <span>{t('counterParts.readyQuantity', { quantity: formatNumber(line.readyQuantity) })}</span> : null}
          {ready > 0 && missing > 0 ? ' · ' : null}
          {missing > 0 ? <span>{t('counterParts.missingQuantity', { quantity: formatNumber(line.missingQuantity) })}</span> : null}
          {ready > 0 && line.storagePlace ? (
            <div>{t('counterParts.storagePlace', { place: line.storagePlace })}</div>
          ) : null}
        </div>
      )}
    </li>
  )
}

/** Ordered parts of one sales order: order what is short, follow it until pickup (AUT-4512). */
export function SalesOrderCounterParts({ orderId }: { orderId: string }) {
  const { t } = useCounterTexts()
  const access = useAccess()
  const mayOrder = can(access, 'parts.requisition.purchase')
  const status = useCounterStatus(orderId, can(access, 'sales.order.read'))
  const demand = useCounterDemand(mayOrder)
  const [open, setOpen] = useState(false)
  const openDialog = useCallback(() => setOpen(true), [])
  const short = (demand.data ?? []).filter((line) => line.salesOrderId === orderId)
  const data = status.data

  if (status.isError) {
    return <p role="alert" className="text-sm text-destructive">{t('counterParts.loadFailed')}</p>
  }
  if (!data || (short.length === 0 && data.lines.length === 0 && data.cancellations.length === 0)) return null

  return (
    <Card data-testid="sales-order-counter-parts">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base font-semibold">{t('counterParts.title')}</CardTitle>
        {short.length > 0 ? (
          <CounterActionButton createAction={createCounterPartOrderAction} variant="default" onRun={openDialog} />
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {data.lines.length > 0 ? (
          <ul className="space-y-3">
            {data.lines.map((line) => (
              <StatusLine key={line.salesOrderItemId} line={line} />
            ))}
          </ul>
        ) : null}
        {data.everythingThere ? (
          <div className="space-y-2">
            <p className="font-medium text-success">{t('counterParts.allThere')}</p>
            <PickupContact orderId={orderId} status={data} />
          </div>
        ) : null}
        {data.cancellations.map((cancellation) => (
          <CancellationChoice key={cancellation.purchaseOrderItemId} cancellation={cancellation} />
        ))}
      </CardContent>
      <CounterOrderDialog lines={short} open={open} onOpenChange={setOpen} />
    </Card>
  )
}
