import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PartsShortage } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { canCreatePartsReservation } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Button } from '@/components/ui/button'
import { formatQuantity } from '@/lib/format'
import { canReserveFromStock, isCoveredByStock } from './shortage-groups'
import { useReserveShortageLine } from './use-shortage-reserve'

const LINK_CLASS = 'font-medium text-foreground hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'

/** Free stock and open order quantities of a shortage line, with links to the stock and the orders (AUT-2763). */
export function ShortageStockLine({ shortage }: { shortage: PartsShortage }) {
  const { t } = useTranslation('finance')
  if (!shortage.catalogItemId) return null
  const label = `${shortage.itemNo} ${shortage.description}`
  const openQuantity = Number(shortage.openOrderQuantity)
  return (
    <div className="text-sm tabular-nums text-muted-foreground" data-testid="shortage-stock">
      <Link
        to={`/inventory/${encodeURIComponent(shortage.catalogItemId)}/ledger`}
        className={LINK_CLASS}
        aria-label={t('shortages.stockLink', { item: label })}
      >
        {t('shortages.stockFree', { quantity: formatQuantity(Number(shortage.freeQuantity)) })}
      </Link>
      {openQuantity > 0 ? (
        <>
          {' · '}
          {t('shortages.stockOrdered', { quantity: formatQuantity(openQuantity) })}
          {' ('}
          {shortage.openOrders.map((order, index) => (
            <span key={order.purchaseOrderId}>
              {index > 0 ? ', ' : ''}
              <Link to={`/purchase-orders/${order.purchaseOrderId}`} className={LINK_CLASS}>
                {order.orderNumber}
              </Link>
            </span>
          ))}
          {')'}
        </>
      ) : null}
      {isCoveredByStock(shortage) && !canReserveFromStock(shortage) ? ` · ${t('shortages.stockSplit')}` : null}
    </div>
  )
}

/** "Reservieren": the main action of a line that the free stock covers. */
export function ShortageReserveButton({ shortage }: { shortage: PartsShortage }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { reserve, isPending } = useReserveShortageLine()
  if (!canCreatePartsReservation(access) || !canReserveFromStock(shortage)) return null
  return (
    <Button
      type="button"
      size="sm"
      className="max-sm:min-h-11"
      aria-busy={isPending}
      aria-label={t('shortages.reserveLine', { item: `${shortage.itemNo} ${shortage.description}` })}
      data-action-id={ENTITY_ACTION_IDS.partsShortageReserve}
      onClick={() => {
        if (!isPending) reserve(shortage)
      }}
    >
      {t('shortages.reserve')}
    </Button>
  )
}
