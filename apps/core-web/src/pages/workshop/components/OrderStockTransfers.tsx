import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useStockTransfers, type StockTransfer } from '@/api/stock-transfers'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { SideCardContent, SideCardHeader } from '@/components/document/SideCardHeader'
import { Card } from '@/components/ui/card'
import { formatNeededBy } from '@/pages/stock-transfers/stock-transfer-context-display'
import { hasOutstanding, receiptProgress, returningQty } from '@/pages/stock-transfers/stock-transfer-progress'

/** AUT-3546: where the parts the order waits for are, so the advisor sees "on the way" and "arrived". */
export function OrderStockTransfers({ orderId }: { orderId: string }) {
  const access = useAccess()
  if (!can(access, 'stock.transfer.read')) return null
  return <OrderStockTransfersCard orderId={orderId} />
}

function OrderStockTransfersCard({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const { data, isError } = useStockTransfers({ workshopOrderId: orderId })
  if (isError) {
    return (
      <p className="text-sm text-destructive">
        {t('orderTransfers.loadFailed')}
      </p>
    )
  }
  if (!data?.length) return null
  return (
    <Card data-testid="order-stock-transfers">
      <SideCardHeader title={t('orderTransfers.title')} compact />
      <SideCardContent compact empty={false}>
        <ul className="space-y-1">
          {data.map((transfer) => (
            <OrderStockTransferRow key={transfer.id} transfer={transfer} />
          ))}
        </ul>
      </SideCardContent>
    </Card>
  )
}

function OrderStockTransferRow({ transfer }: { transfer: StockTransfer }) {
  const { t } = useTranslation('workshop')
  const neededBy = formatNeededBy(transfer.neededBy)
  return (
    <li className="flex flex-wrap items-center gap-x-3 text-sm">
      <Link
        to={`/stock-transfers/${transfer.id}`}
        className="inline-flex min-h-11 items-center whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline md:min-h-0"
      >
        {transfer.transferNumber}
      </Link>
      <span>
        {statusKeys(transfer)
          .map((key) => t(`orderTransfers.status.${key}`, statusParams(transfer)))
          .join(' · ')}
      </span>
      {neededBy ? <span className="text-muted-foreground">{t('orderTransfers.neededBy', { date: neededBy })}</span> : null}
    </li>
  )
}

const receivedLines = (transfer: StockTransfer) => transfer.lines.filter((line) => Number(line.receivedQty) > 0)

type StatusKey = Exclude<StockTransfer['status'], 'COMPLETED'> | 'ARRIVED' | 'PARTLY_ARRIVED' | 'NOTHING_ARRIVED' | 'CLARIFICATION' | 'RETURNING'

function statusKeys(transfer: StockTransfer): StatusKey[] {
  if (transfer.status === 'COMPLETED') return [completedKey(transfer)]
  return transfer.status === 'SHIPPED' ? shippedKeys(transfer) : [transfer.status]
}

/** A completed transfer only says "arrived" when something was actually received (not returned or lost). */
function completedKey(transfer: StockTransfer): StatusKey {
  if (receivedLines(transfer).length === 0) return 'NOTHING_ARRIVED'
  return receiptProgress(transfer) === 'DIFFERENCE' ? 'PARTLY_ARRIVED' : 'ARRIVED'
}

/**
 * A shipped transfer can have several states at once (one line arrived, another going back), and "on the way" only
 * holds while something is still outstanding.
 */
function shippedKeys(transfer: StockTransfer): StatusKey[] {
  const arrived = receivedLines(transfer).length > 0
  const keys: StatusKey[] = []
  if (arrived) keys.push('PARTLY_ARRIVED')
  else if (hasOutstanding(transfer)) keys.push('SHIPPED')
  if (receiptProgress(transfer) === 'CLARIFICATION') keys.push('CLARIFICATION')
  if (transfer.lines.some((line) => returningQty(line) > 0)) keys.push('RETURNING')
  return keys.length > 0 ? keys : ['SHIPPED']
}

function statusParams(transfer: StockTransfer) {
  const bins = [...new Set(receivedLines(transfer).flatMap((line) => line.toBinCode ?? []))]
  return { site: transfer.fromSiteName ?? '', bin: bins.join(', ') }
}
