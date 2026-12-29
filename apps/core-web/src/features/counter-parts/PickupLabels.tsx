import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useCounterStatus } from '@/api/counter-parts'
import type { PurchaseOrder } from '@/api/types'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createCounterPartPrintLabelsAction } from '@/features/actions/counter-part-actions'
import { CounterActionButton } from './CounterActionButton'
import { formatNumber } from '@/lib/format'
import { useCounterTexts } from './use-counter-texts'

const printLabels = () => window.print()

const PRINT_STYLES = `
  @media print {
    body > *:not(.pickup-label-sheet) { display: none !important; }
    .pickup-label-sheet { display: block !important; }
    .pickup-label { break-after: page; padding: 6mm; color: black; background: white; }
    .pickup-label:last-child { break-after: auto; }
  }
  .pickup-label-sheet { display: none; }
`

type LabelItem = PurchaseOrder['items'][number]

/** Received lines that were bought for a customer and are still wanted. */
export function labelItems(order: Pick<PurchaseOrder, 'items'>): LabelItem[] {
  return order.items.filter(
    (item) => item.sales_link && !item.sales_link.lineCancelled && !item.sales_link.decision && Number(item.quantity_received) > 0,
  )
}

function ReadyNotice({ orderId, orderNumber }: { orderId: string; orderNumber: string }) {
  const { t } = useCounterTexts()
  const { data } = useCounterStatus(orderId)
  if (!data?.everythingThere || data.emailSentAt) return null
  return (
    <Link to={`/sales-orders/${orderId}`} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">
      {orderNumber}: {t('counterParts.informCustomer')}
    </Link>
  )
}

/** After the goods receipt: whom each part is for, a label to stick on it and the "all here" notice. */
export function PickupLabels({ order }: { order: Pick<PurchaseOrder, 'items'> }) {
  const { t } = useCounterTexts()
  const items = labelItems(order)
  if (items.length === 0) return null
  const orders = new Map(items.map((item) => [item.sales_link!.salesOrderId, item.sales_link!.salesOrderNumber]))
  const text = (item: LabelItem) => `${item.catalog_item?.sku ?? ''} · ${item.catalog_item?.name ?? ''}`

  return (
    <Card data-testid="pickup-labels">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base font-semibold">{t('counterParts.labelsTitle')}</CardTitle>
        <CounterActionButton createAction={createCounterPartPrintLabelsAction} onRun={printLabels} size="sm" className={SIDE_ACTION} />
      </CardHeader>
      <CardContent className="space-y-2">
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className="rounded-md border p-3">
              <div className="break-words font-semibold">{item.sales_link!.customerName}</div>
              <div className="font-mono">{item.sales_link!.salesOrderNumber}</div>
              <div className="break-words text-sm text-muted-foreground">{text(item)} · {formatNumber(item.quantity_received)}×</div>
            </li>
          ))}
        </ul>
        {[...orders].map(([id, number]) => (
          <ReadyNotice key={id} orderId={id} orderNumber={number} />
        ))}
      </CardContent>
      {createPortal(
        <div className="pickup-label-sheet">
          <style>{PRINT_STYLES}</style>
          {items.map((item) => (
            <div key={item.id} className="pickup-label">
              <p className="text-2xl font-bold">{item.sales_link!.customerName}</p>
              <p className="font-mono text-xl">{item.sales_link!.salesOrderNumber}</p>
              <p>{text(item)} · {formatNumber(item.quantity_received)}×</p>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </Card>
  )
}
