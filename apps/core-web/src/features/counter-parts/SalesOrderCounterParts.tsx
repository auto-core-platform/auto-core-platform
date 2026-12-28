import { useCounterStatus, type CounterOrderStatus } from '@/api/counter-parts'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createCounterPartOrderAction } from '@/features/actions/counter-part-actions'
import { LineSupplyInfo } from '@/features/part-supply/LineSupplyInfo'
import { formatNumber } from '@/lib/format'
import { CancellationChoice } from './CancellationChoice'
import { CounterActionButton } from './CounterActionButton'
import { PickupContact } from './PickupContact'
import type { CounterOrdering } from './use-counter-ordering'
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
        <div className="text-xs text-muted-foreground">
          {ready > 0 ? <span>{t('counterParts.readyQuantity', { quantity: formatNumber(line.readyQuantity) })}</span> : null}
          {ready > 0 && missing > 0 ? ' · ' : null}
          {missing > 0 ? <span>{t('counterParts.notReadyQuantity', { quantity: formatNumber(line.missingQuantity) })}</span> : null}
          {ready > 0 && line.storagePlace ? (
            <div>{t('counterParts.storagePlace', { place: line.storagePlace })}</div>
          ) : null}
        </div>
      )}
      <LineSupplyInfo lineId={line.salesOrderItemId} />
    </li>
  )
}

/** Parts of one sales order that a supplier brings: order what is short, follow it until pickup (AUT-4512). */
export function SalesOrderCounterParts({
  orderId,
  ordering,
  orderIsMainAction = false,
}: {
  orderId: string
  ordering: CounterOrdering
  /** The page already offers ordering as its main action. */
  orderIsMainAction?: boolean
}) {
  const { t } = useCounterTexts()
  const access = useAccess()
  const { data, isError } = useCounterStatus(orderId, can(access, 'sales.order.read'))
  const offersOrder = ordering.lines.length > 0 && !orderIsMainAction

  if (isError) {
    return <p role="alert" className="text-sm text-destructive">{t('counterParts.loadFailed')}</p>
  }
  if (!data || (!offersOrder && data.lines.length === 0 && data.cancellations.length === 0)) return null

  return (
    <Card data-testid="sales-order-counter-parts">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('counterParts.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 px-4 pb-3 text-sm">
        {data.lines.length > 0 ? (
          <ul className="space-y-3">
            {data.lines.map((line) => (
              <StatusLine key={line.salesOrderItemId} line={line} />
            ))}
          </ul>
        ) : null}
        {offersOrder ? <CounterActionButton createAction={createCounterPartOrderAction} onRun={ordering.openDialog} /> : null}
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
    </Card>
  )
}
