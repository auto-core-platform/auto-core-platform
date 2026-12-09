import type { Access } from '@/access/access'
import { DataTableStatusFilterChips } from '@/components/data-table/data-table-status-filter-chips'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import type { createPurchaseOrderListActions } from '@/features/actions/purchasing-vendor-actions'

/** Toolbar toggle of the derived `OVERDUE` list filter; once active it shows as a removable status chip. */
export function PurchaseOrderOverdueFilter({
  active,
  action,
  access,
  onActivate,
  onRemove,
}: {
  active: boolean
  action: ReturnType<typeof createPurchaseOrderListActions>['filterOverdue']
  access: Access
  onActivate: () => void
  onRemove: () => void
}) {
  if (active) return <DataTableStatusFilterChips statusFilter="OVERDUE" onRemoveStatus={onRemove} />
  return (
    <RegistryActionButton
      action={action}
      record={{}}
      runContext={{ onFilterOverdue: onActivate }}
      access={access}
      size="sm"
      showIcon={false}
      className="h-11 px-2.5 md:h-8"
      data-testid="purchase-order-overdue-filter"
    />
  )
}
