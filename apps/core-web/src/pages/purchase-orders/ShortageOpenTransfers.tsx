import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PartsShortage } from '@/api/types'
import { formatQuantity } from '@/lib/format'

/** "2 unterwegs aus Wien · TR-…": the open transfers of a shortage line, each with its link. */
export function ShortageOpenTransfers({ transfers }: { transfers: PartsShortage['openTransfers'] }) {
  const { t } = useTranslation('finance')
  return transfers.map((transfer) => (
    <div key={transfer.transferId} data-testid="shortage-transfer">
      {t(`shortages.transferState.${transfer.status}`, { quantity: formatQuantity(Number(transfer.quantity)), site: transfer.fromSiteName })}
      {' · '}
      <Link
        to={`/stock-transfers/${transfer.transferId}`}
        className="font-medium text-foreground hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
      >
        {transfer.transferNumber}
      </Link>
    </div>
  ))
}
