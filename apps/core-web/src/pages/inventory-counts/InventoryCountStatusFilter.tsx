import { useTranslation } from 'react-i18next'
import { StatusQuickFilterToggle } from '@/components/data-table/data-table-status-quick-filters'
import { useStatusLabel } from '@/lib/i18n/enum-labels'
import { INVENTORY_COUNT_STATUS_FILTERS } from '@/api/inventory-count-list'
import type { InventoryCountStatus } from '@/api/inventory-counts'

function StatusChip({ status, pressed, onToggle }: { status: InventoryCountStatus; pressed: boolean; onToggle: () => void }) {
  const { t } = useTranslation('inventory')
  const statusLabel = useStatusLabel(status)
  // COMPLETED is the "Zu buchen" quick filter: counted and closed, waiting for the posting.
  const label = status === 'COMPLETED' ? t('inventoryCounts.list.toPost') : statusLabel
  return (
    <StatusQuickFilterToggle pressed={pressed} testId={`inventory-count-status-${status}`} onClick={onToggle}>
      {label}
    </StatusQuickFilterToggle>
  )
}

/** One-tap status chips; the applied status lives in the URL (`filter_status`), a second tap clears it. */
export function InventoryCountStatusFilter({
  active,
  onChange,
}: {
  active: InventoryCountStatus | undefined
  onChange: (status: InventoryCountStatus | undefined) => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <div role="group" aria-label={t('inventoryCounts.list.statusFilterLabel')} className="flex flex-wrap gap-2">
      {INVENTORY_COUNT_STATUS_FILTERS.map((status) => (
        <StatusChip key={status} status={status} pressed={active === status} onToggle={() => onChange(active === status ? undefined : status)} />
      ))}
    </div>
  )
}
