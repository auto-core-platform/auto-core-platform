import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useStockTransfers, type StockTransfer } from '@/api/stock-transfers'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatNeededBy } from '@/pages/stock-transfers/stock-transfer-context-display'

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
      <CardHeader>
        <CardTitle>{t('orderTransfers.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-1">
          {data.map((transfer) => (
            <OrderStockTransferRow key={transfer.id} transfer={transfer} />
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

function OrderStockTransferRow({ transfer }: { transfer: StockTransfer }) {
  const { t } = useTranslation('workshop')
  const neededBy = formatNeededBy(transfer.neededBy)
  return (
    <li className="flex flex-wrap items-center gap-x-3 text-base md:text-sm">
      <Link
        to={`/stock-transfers/${transfer.id}`}
        className="inline-flex min-h-11 items-center whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline md:min-h-0"
      >
        {transfer.transferNumber}
      </Link>
      <span>{t(`orderTransfers.status.${statusKey(transfer)}`, statusParams(transfer))}</span>
      {neededBy ? <span className="text-muted-foreground">{t('orderTransfers.neededBy', { date: neededBy })}</span> : null}
    </li>
  )
}

const receivedLines = (transfer: StockTransfer) => transfer.lines.filter((line) => Number(line.receivedQty) > 0)

/** A completed transfer only says "arrived" when something was actually received (not returned or lost). */
function statusKey(transfer: StockTransfer) {
  if (transfer.status !== 'COMPLETED') return transfer.status
  return receivedLines(transfer).length > 0 ? 'ARRIVED' : 'NOTHING_ARRIVED'
}

function statusParams(transfer: StockTransfer) {
  const bins = [...new Set(receivedLines(transfer).flatMap((line) => line.toBinCode ?? []))]
  return { site: transfer.fromSiteName ?? '', bin: bins.join(', ') }
}
