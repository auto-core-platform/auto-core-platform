import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useReplenishment } from '@/api/replenishment'
import { useVendors } from '@/api/vendors'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { createPartsShortageOrderAction } from '@/features/actions/parts-shortage-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { toRefillLine, type RefillLine } from './refill-lines'
import { RefillGroupCard } from './RefillGroupCard'
import { suggestVendors, vendorPool } from './shortage-groups'
import { useRefillSelection } from './use-refill-selection'
import { useShortageOrderEntries, type ShortageOrderEntry } from './use-shortage-reserve'
import { toChoice } from './use-shortage-vendor'

/** Cmd+K on the refill list: "Bestellen" for every ready card (ADR-0036). */
function useRefillOrderPalette(orders: Record<string, ShortageOrderEntry>) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  useEffect(() => {
    const action = createPartsShortageOrderAction({
      label: t('shortages.order'),
      entries: Object.entries(orders).map(([key, entry]) => ({ key, label: entry.label })),
    })
    const items = mapRegistryActionsToPalette([action], access, {}, { order: (key: string) => orders[key]?.run() }, () => '')
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('shortages.refill.tab'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [access, orders, t])
}

/** One card per proposed vendor; lines without a vendor come last. */
function groupByVendor(lines: RefillLine[], vendorOf: (line: RefillLine) => string | null) {
  const groups = new Map<string | null, RefillLine[]>()
  for (const line of lines) groups.set(vendorOf(line), [...(groups.get(vendorOf(line)) ?? []), line])
  return [...groups].sort(([a], [b]) => Number(a === null) - Number(b === null))
}

/** AUT-3142: stock articles below their minimum, ordered per vendor. */
export function RefillQueue() {
  const { t } = useTranslation('finance')
  const proposals = useReplenishment()
  const listed = useVendors({ page: 1, pageSize: 100, filters: [] })
  const selection = useRefillSelection()
  const { orders, register } = useShortageOrderEntries()
  useRefillOrderPalette(orders)

  // The vendor proposal needs the list; grouping while it loads would move every line a moment later.
  if (proposals.isLoading || listed.isLoading) {
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">{t('shared.loading')}</span>
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }
  const lines = (proposals.data ?? []).map(toRefillLine)
  if (proposals.isLoadingError || lines.length === 0) {
    return (
      <Empty>
        <EmptyDescription>{t(proposals.isLoadingError ? 'shortages.refill.loadFailed' : 'shortages.refill.empty')}</EmptyDescription>
      </Empty>
    )
  }
  const active = (listed.data?.data ?? []).filter((vendor) => vendor.is_active !== false).map(toChoice)
  const vendors = vendorPool(active, lines, selection.movedVendors)
  const suggestions = suggestVendors(lines, vendors)
  const vendorOf = (line: RefillLine) => selection.lineVendor(line)?.id ?? suggestions.get(line.catalogItemId) ?? null
  return groupByVendor(lines, vendorOf).map(([vendorId, grouped]) => {
    const vendor = vendors.find((candidate) => candidate.id === vendorId) ?? null
    return (
      <RefillGroupCard
        key={vendorId ?? 'none'}
        cardId={`refill-vendor-${vendorId ?? 'none'}`}
        title={vendor?.name ?? t('shortages.noVendorGroup')}
        lines={grouped}
        vendor={vendor}
        selection={selection}
        onOrderReady={register}
      />
    )
  })
}
