import { useTranslation } from 'react-i18next'

import type { InventoryItem } from '@/api/types'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { PartStatusBadge } from '@/components/inventory/PartStatusBadge'
import { SupersededByLink } from '@/components/inventory/SupersededByLink'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { formatCurrency } from '@/lib/format'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { primaryLocationLabel } from '@/lib/primary-location-label'

export function InventoryStatusCell({ item }: { item: InventoryItem }) {
  if (isDataTablePendingRow(item) || item.status === 'IN_STOCK') return null
  // "Ersetzt durch X" already says it: one element, no extra "Ersetzt" badge.
  if (item.superseded_by) return <SupersededByLink item={item} />
  return (
    <div className="flex flex-col items-start">
      <StatusBadge status={item.status} />
    </div>
  )
}

/** Pending rows show the entered name and a pending icon, never the article number. */
export function InventoryPartCell({ item }: { item: InventoryItem }) {
  const { t } = useTranslation('common')
  if (isDataTablePendingRow(item)) {
    return (
      <span className="inline-flex items-center gap-2 font-medium text-foreground">
        <DataTablePendingIcon label={t('dataTable.loading.pendingRow')} />
        {item.name}
      </span>
    )
  }
  return (
    <div className="flex flex-col">
      <span className="whitespace-nowrap font-bold text-foreground">{item.sku}</span>
      {item.brand ? <span className="text-sm text-muted-foreground">{item.brand}</span> : null}
    </div>
  )
}

export function InventoryDescriptionCell({
  item,
  onDismiss,
  onEdit,
}: {
  item: InventoryItem
  onDismiss: (localId: string) => void
  onEdit: (localId: string) => void
}) {
  const { t } = useTranslation('inventory')
  if (!isDataTablePendingRow(item)) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2 text-foreground">
        {item.name}
        <PartStatusBadge inactive={item.inactive} discontinued={item.discontinued} />
      </span>
    )
  }
  const failure = (item as PendingCreateRow<InventoryItem>).pendingFailure
  if (!failure) return null
  return (
    <InteractionErrorMarker
      message={failure}
      action={{ label: t('addItemDialog.editAgain'), onClick: () => onEdit(item.id) }}
      onDismiss={() => onDismiss(item.id)}
    />
  )
}

export function InventoryLocationCell({ item }: { item: InventoryItem }) {
  const formatQuantity = useQuantityWithUnit()
  if (isDataTablePendingRow(item)) return null
  if (!item.warehouse_location) return null
  const quantity = item.warehouse_location_quantity
  return (
    <span className="text-muted-foreground">
      {primaryLocationLabel(item.warehouse_location, item.warehouse_location_more)}
      {quantity != null && ` · ${formatQuantity(quantity, item.unit)}`}
    </span>
  )
}

export function InventoryDefaultLocationCell({ item }: { item: InventoryItem }) {
  if (isDataTablePendingRow(item)) return null
  if (!item.default_location) return null
  return <span className="text-muted-foreground">{item.default_location}</span>
}

/** Pending rows show no price. */
export function InventoryPriceCell({ item }: { item: InventoryItem }) {
  if (isDataTablePendingRow(item) || !Number.isFinite(item.price)) return null
  return <div className="font-medium">{formatCurrency(item.price)}</div>
}

/** Stock at or below this quantity is highlighted. */
const LOW_STOCK_MAX = 2

/** Available quantity with unit; low stock is highlighted and labelled for screen readers. Pending rows show nothing. */
export function InventoryQuantityCell({ item }: { item: InventoryItem }) {
  const { t } = useTranslation('inventory')
  const formatQuantity = useQuantityWithUnit()
  if (isDataTablePendingRow(item) || !Number.isFinite(item.quantity_available)) return null
  const low = item.quantity_available <= LOW_STOCK_MAX
  // At 0 the status column already says "Nicht auf Lager"; the low-stock label only applies above 0.
  const labelLow = low && item.quantity_available > 0
  return (
    <span data-low-stock={low} className={low ? 'font-semibold text-destructive' : 'font-medium'}>
      {formatQuantity(item.quantity_available, item.unit)}
      {labelLow ? <span className="sr-only"> ({t('partsList.lowStock')})</span> : null}
    </span>
  )
}
