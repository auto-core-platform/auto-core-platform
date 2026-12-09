import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DataTableStatusFilterChips } from '@/components/data-table/data-table-status-filter-chips'

/** Toolbar toggle of the derived `OVERDUE` list filter; once active it shows as a removable status chip. */
export function PurchaseOrderOverdueFilter({
  active,
  onActivate,
  onRemove,
}: {
  active: boolean
  onActivate: () => void
  onRemove: () => void
}) {
  const { t } = useTranslation('finance')
  if (active) return <DataTableStatusFilterChips statusFilter="OVERDUE" onRemoveStatus={onRemove} />
  return (
    <Button type="button" variant="outline" size="sm" className="h-11 px-2.5 md:h-8" onClick={onActivate} data-testid="purchase-order-overdue-filter">
      {t('purchaseOrders.delivery.filterOverdue')}
    </Button>
  )
}
