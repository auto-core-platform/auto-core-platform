import { useTranslation } from 'react-i18next'
import type { StockTransfer } from '@/api/stock-transfers'
import { formatNumber } from '@/lib/format'
import { hasAvailability, shippableQty } from './stock-transfer-approval-shortfall'

type TransferLine = StockTransfer['lines'][number]

/** Source-site stock for one position: total, a warning when it is short, and the bins it sits in. */
export function AvailabilityCell({ line, transfer }: { line: TransferLine; transfer: StockTransfer }) {
  const { t } = useTranslation(['inventory'])
  if (!hasAvailability(line)) return <>{t('inventory:shared.emDash')}</>

  const available = Number(line.availableQty)
  const shippable = shippableQty(line)
  const needed = Number(transfer.status === 'REQUESTED' ? line.requestedQty : line.approvedQty)
  const isShort = shippable < needed
  const bins = line.availableByBin ?? []

  return (
    <div className="space-y-1" data-testid="line-availability">
      <div className={isShort ? 'font-medium text-warning' : 'font-medium'} role={isShort ? 'status' : undefined}>
        {isShort
          ? t('inventory:stockTransfers.detail.availability.short', {
              available: formatNumber(shippable),
              requested: formatNumber(needed),
            })
          : formatNumber(available)}
      </div>
      {bins.length > 0 ? (
        <ul className="text-xs text-muted-foreground" aria-label={t('inventory:stockTransfers.detail.availability.binsLabel')}>
          {bins.map((bin) => (
            <li key={bin.locationId} className="break-words">
              {bin.code}: {formatNumber(Number(bin.qty))}
            </li>
          ))}
        </ul>
      ) : isShort ? null : (
        <div className="text-xs text-muted-foreground">{t('inventory:stockTransfers.detail.availability.none')}</div>
      )}
    </div>
  )
}
