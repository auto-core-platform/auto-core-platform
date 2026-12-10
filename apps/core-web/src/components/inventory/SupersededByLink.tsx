import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { InventoryItem } from '@/api/types'
import { useQuantityWithUnit } from '@/lib/inventory-unit'

const ledgerPath = (id: string) => `/inventory/${encodeURIComponent(id)}/ledger`

/** "Ersetzt durch <SKU>": link to the direct successor of a superseded item. */
export function SupersededByLink({ item }: { item: Pick<InventoryItem, 'superseded_by'> }) {
  const { t } = useTranslation('inventory')
  const successor = item.superseded_by
  if (!successor) return null
  return (
    <Link
      to={ledgerPath(successor.id)}
      onClick={(event) => event.stopPropagation()}
      data-testid="superseded-by-link"
      className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
    >
      {t('supersession.supersededBy', { sku: successor.sku })}
    </Link>
  )
}

/** Detail only: the available end of the chain with its quantity (hidden when it equals the direct successor line). */
export function AvailableSuccessorLink({ item }: { item: Pick<InventoryItem, 'available_successor'> }) {
  const { t } = useTranslation('inventory')
  const formatQuantity = useQuantityWithUnit()
  const end = item.available_successor
  if (!end) return null
  return (
    <p className="text-sm text-muted-foreground">
      {t('supersession.availableNow')}{' '}
      <Link
        to={ledgerPath(end.id)}
        data-testid="available-successor-link"
        className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
      >
        {end.sku}
      </Link>{' '}
      ({formatQuantity(end.quantity_available)})
    </p>
  )
}
