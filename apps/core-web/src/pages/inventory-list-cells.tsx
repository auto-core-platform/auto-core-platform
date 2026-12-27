import { useTranslation } from 'react-i18next'

import type { InventoryItem } from '@/api/types'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { useIsTablet } from '@/components/data-table/use-tablet-column-visibility'
import { OnOrderLinks, hasOnOrder } from '@/components/inventory/OnOrderLinks'
import { PartStatusBadge } from '@/components/inventory/PartStatusBadge'
import { SupersededByLink } from '@/components/inventory/SupersededByLink'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { useIsMobile } from '@/hooks/use-mobile'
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

/**
 * Pending rows show the entered name and a pending icon, never the article number.
 * Without a visible location column (phone card, tablet) the location stands under the article number.
 */
export function InventoryPartCell({ item, locationColumnShown = true }: { item: InventoryItem; locationColumnShown?: boolean }) {
  const { t } = useTranslation('common')
  const phone = useIsMobile()
  const tablet = useIsTablet()
  const showLocation = phone || (tablet && !locationColumnShown)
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
      {/* Not part of the article number in the CSV export. */}
      {showLocation ? (
        <div data-csv-skip className="max-w-40 whitespace-normal break-words text-sm font-normal max-md:max-w-none">
          <InventoryLocationCell item={item} />
        </div>
      ) : null}
    </div>
  )
}

export function InventoryDescriptionCell({
  item,
  onDismiss,
  onEdit,
  statusColumnShown = true,
}: {
  item: InventoryItem
  onDismiss: (localId: string) => void
  onEdit: (localId: string) => void
  statusColumnShown?: boolean
}) {
  const { t } = useTranslation('inventory')
  const tablet = useIsTablet()
  if (!isDataTablePendingRow(item)) {
    const name = (
      <span className="inline-flex flex-wrap items-center gap-2 text-foreground">
        {item.name}
        {item.inactive ? (
          // The export reads the displayed text; the badge is no part of the description.
          <span data-csv-skip>
            <PartStatusBadge inactive discontinued={item.discontinued} />
          </span>
        ) : null}
      </span>
    )
    if (!tablet || statusColumnShown || !item.superseded_by) return name
    return (
      <div className="flex flex-col items-start">
        {name}
        <div data-csv-skip>
          <InventoryStatusCell item={item} />
        </div>
      </div>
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

/** Tablets show the total only, so the column stays at one line; the article page lists the orders. */
export function InventoryOnOrderCell({ item }: { item: InventoryItem }) {
  const formatQuantity = useQuantityWithUnit()
  if (!useIsTablet() || !hasOnOrder(item)) return <OnOrderLinks item={item} />
  return <span className="whitespace-nowrap font-medium">{formatQuantity(item.quantity_on_order ?? 0, item.unit)}</span>
}

/** Pending rows show no price. */
export function InventoryPriceCell({ item }: { item: InventoryItem }) {
  if (isDataTablePendingRow(item) || !Number.isFinite(item.price)) return null
  return <div className="font-medium">{formatCurrency(item.price)}</div>
}

/** Available quantity with unit; low stock is highlighted and labelled for screen readers. Pending rows show nothing. */
export function InventoryQuantityCell({ item }: { item: InventoryItem }) {
  const { t } = useTranslation('inventory')
  const formatQuantity = useQuantityWithUnit()
  if (isDataTablePendingRow(item) || !Number.isFinite(item.quantity_available)) return null
  // Without a minimum stock only "nothing left" warns (AUT-3142).
  const low = item.quantity_available <= 0 || (item.min_stock != null && item.quantity_available < item.min_stock)
  // At 0 the status column already says "Nicht auf Lager"; the low-stock label only applies above 0.
  const labelLow = low && item.quantity_available > 0
  return (
    <span data-low-stock={low} className={low ? 'font-semibold text-destructive' : 'font-medium'}>
      {formatQuantity(item.quantity_available, item.unit)}
      {labelLow ? <span className="sr-only"> ({t('partsList.lowStock')})</span> : null}
    </span>
  )
}
