import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { usePartsShortages } from '@/api/parts-requisitions'
import { usePurchaseOrders } from '@/api/purchase-orders'
import { useVendors } from '@/api/vendors'
import { PageHeader } from '@/components/layout/PageHeader'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { PartsShortage, Vendor } from '@/api/types'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { groupShortagesByMake, groupShortagesByVendor, shortageGroupKey, suggestVendors } from './shortage-groups'
import { ShortageGroupCard } from './ShortageGroupCard'
import { ShortageTransferDialog } from './ShortageTransferDialog'
import { useShortageOrderEntries, useShortageReservePalette, type RegisterShortageOrder } from './use-shortage-reserve'
import { useShortageSelection } from './use-shortage-selection'
import { useShortageTransferTarget, type StartShortageTransfer } from './use-shortage-transfer'

type ShortageView = 'vendor' | 'make'

function ViewToggle({ value, onChange }: { value: ShortageView; onChange: (value: ShortageView) => void }) {
  const { t } = useTranslation('finance')
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={value}
      // Radix reports '' when the active item is pressed again: keep the current view.
      onValueChange={(next) => next && onChange(next as ShortageView)}
      aria-label={t('shortages.groupBy')}
      className="justify-start"
    >
      <ToggleGroupItem value="vendor">{t('shortages.byVendor')}</ToggleGroupItem>
      <ToggleGroupItem value="make">{t('shortages.byMake')}</ToggleGroupItem>
    </ToggleGroup>
  )
}

/** The queue as one card per vendor (default) or per vehicle make; both order through the same card. */
function ShortageCards({ view, shortages, vendors, vendorsLoaded, vendorsLoading, onTransfer, onOrderReady }: {
  view: ShortageView
  shortages: PartsShortage[]
  vendors: Vendor[]
  vendorsLoaded: boolean
  vendorsLoading: boolean
  onTransfer: StartShortageTransfer
  onOrderReady: RegisterShortageOrder
}) {
  const { t } = useTranslation('finance')
  const selection = useShortageSelection()
  const [makeVendors, setMakeVendors] = useState<Record<string, string>>({})
  const drafts = usePurchaseOrders({ page: 1, pageSize: 100, sortField: 'createdAt', sortDirection: 'desc', filters: [{ field: 'status', value: 'DRAFT' }] })
  const shared = { selection, vendors, vendorsLoaded, onTransfer, onOrderReady, drafts: drafts.data?.data ?? [] }

  if (view === 'make') {
    return groupShortagesByMake(shortages).map((group) => {
      const key = shortageGroupKey(group.brandId, group.make)
      return (
        <ShortageGroupCard
          {...shared}
          key={key}
          cardId={`shortage-${key}`}
          title={group.make}
          shortages={group.shortages}
          vendorId={makeVendors[key] ?? ''}
          onVendorChange={(vendorId) => setMakeVendors((previous) => ({ ...previous, [key]: vendorId }))}
        />
      )
    })
  }

  // Proposals need the vendor list; grouping while it loads would move every line a moment later.
  if (vendorsLoading) return null
  const suggestions = suggestVendors(shortages, vendors)
  const vendorOf = (shortage: PartsShortage) => {
    const id = selection.lineVendor(shortage) ?? suggestions.get(shortage.workshopTaskLineItemId)
    return vendors.some((vendor) => vendor.id === id) ? (id ?? null) : null
  }
  return groupShortagesByVendor(shortages, vendorOf).map((group) => (
    <ShortageGroupCard
      {...shared}
      key={group.vendorId ?? 'none'}
      cardId={`shortage-vendor-${group.vendorId ?? 'none'}`}
      title={vendors.find((vendor) => vendor.id === group.vendorId)?.name ?? t('shortages.noVendorGroup')}
      shortages={group.shortages}
      vendorId={group.vendorId ?? ''}
      onVendorChange={(vendorId, moved) => selection.moveToVendor(moved, vendorId)}
    />
  ))
}

/** Loading, failed and empty queue first; otherwise the view toggle and its cards. */
function ShortageQueueContent({ shortages, onTransfer, onOrderReady }: { shortages: ReturnType<typeof usePartsShortages>; onTransfer: StartShortageTransfer; onOrderReady: RegisterShortageOrder }) {
  const { t } = useTranslation('finance')
  const [searchParams, setSearchParams] = useSearchParams()
  const view: ShortageView = searchParams.get('view') === 'make' ? 'make' : 'vendor'
  const vendors = useVendors({ page: 1, pageSize: 100, filters: [] })
  const lines = shortages.data ?? []

  if (shortages.isLoading) {
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">{t('shared.loading')}</span>
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }
  if (shortages.error || lines.length === 0) {
    return (
      <Empty>
        <EmptyDescription>{t(shortages.error ? 'shortages.loadFailed' : 'shortages.empty')}</EmptyDescription>
      </Empty>
    )
  }
  return (
    <>
      <ViewToggle value={view} onChange={(next) => setSearchParams(next === 'make' ? { view: next } : {}, { replace: true })} />
      <ShortageCards view={view} shortages={lines} vendors={vendors.data?.data ?? []} vendorsLoaded={vendors.isSuccess} vendorsLoading={vendors.isLoading} onTransfer={onTransfer} onOrderReady={onOrderReady} />
    </>
  )
}

/** Open part requests of workshop orders, ordered per vendor (AUT-2781) or vehicle make (AUT-1575). */
export default function PartsShortageQueue() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const shortages = usePartsShortages()
  const { target, startTransfer, closeTransfer } = useShortageTransferTarget()
  const { orders, register } = useShortageOrderEntries()
  useShortageReservePalette(shortages.data ?? [], startTransfer, orders)

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('shortages.title')}
      />
      <ShortageQueueContent shortages={shortages} onTransfer={startTransfer} onOrderReady={register} />
      {target ? <ShortageTransferDialog target={target} onClose={closeTransfer} /> : null}
    </div>
  )
}
