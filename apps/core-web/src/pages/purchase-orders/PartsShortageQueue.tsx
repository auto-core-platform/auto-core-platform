import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { usePartsShortages } from '@/api/parts-requisitions'
import { usePurchaseOrders } from '@/api/purchase-orders'
import { useVendors } from '@/api/vendors'
import { PageHeader } from '@/components/layout/PageHeader'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { PartsShortage } from '@/api/types'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { CounterDemandSection, CounterPickupSection } from '@/features/counter-parts/CounterDemandSections'
import { PartCancellationSection } from '@/features/part-cancellations/PartCancellationSection'
import type { AlreadyOrderedLine } from './already-ordered'
import { AlreadyOrderedNotice } from './AlreadyOrderedNotice'
import { groupShortagesByMake, groupShortagesByVendor, shortageGroupKey, suggestVendors, vendorPool, type VendorChoice } from './shortage-groups'
import { ShortageGroupCard } from './ShortageGroupCard'
import { ShortageTransferDialog } from './ShortageTransferDialog'
import { useShortageOrderEntries, useShortageReservePalette, type RegisterShortageOrder } from './use-shortage-reserve'
import { useShortageSelection } from './use-shortage-selection'
import { useShortageTransferTarget, type StartShortageTransfer } from './use-shortage-transfer'
import { toChoice } from './use-shortage-vendor'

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
function ShortageCards({ view, shortages, listedVendors, vendorsLoading, onTransfer, onOrderReady, onAlreadyOrdered }: {
  view: ShortageView
  shortages: PartsShortage[]
  /** First page of the vendor list; the cards search the rest on the server (AUT-2782). */
  listedVendors: VendorChoice[]
  vendorsLoading: boolean
  onTransfer: StartShortageTransfer
  onOrderReady: RegisterShortageOrder
  onAlreadyOrdered: (lines: AlreadyOrderedLine[]) => void
}) {
  const { t } = useTranslation('finance')
  const selection = useShortageSelection()
  const [makeVendors, setMakeVendors] = useState<Record<string, VendorChoice>>({})
  const drafts = usePurchaseOrders({ page: 1, pageSize: 100, sortField: 'createdAt', sortDirection: 'desc', filters: [{ field: 'status', value: 'DRAFT' }] })
  const shared = { selection, onTransfer, onOrderReady, onAlreadyOrdered, drafts: drafts.data?.data ?? [] }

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
          vendor={makeVendors[key] ?? null}
          onVendorChange={(vendor) => setMakeVendors((previous) => ({ ...previous, [key]: vendor }))}
        />
      )
    })
  }

  // Proposals need the vendor list; grouping while it loads would move every line a moment later.
  if (vendorsLoading) return null
  const vendors = vendorPool(listedVendors, shortages, selection.movedVendors)
  const suggestions = suggestVendors(shortages, vendors)
  const vendorOf = (shortage: PartsShortage) => selection.lineVendor(shortage)?.id ?? suggestions.get(shortage.workshopTaskLineItemId) ?? null
  return groupShortagesByVendor(shortages, vendorOf).map((group) => {
    const vendor = vendors.find((candidate) => candidate.id === group.vendorId) ?? null
    return (
      <ShortageGroupCard
        {...shared}
        key={group.vendorId ?? 'none'}
        cardId={`shortage-vendor-${group.vendorId ?? 'none'}`}
        title={vendor?.name ?? t('shortages.noVendorGroup')}
        shortages={group.shortages}
        vendor={vendor}
        onVendorChange={(picked, moved) => selection.moveToVendor(moved, picked)}
      />
    )
  })
}

/** Loading, load error and empty state of the queue; otherwise the order groups. */
function ShortageQueueBody({ isLoading, failed, isEmpty, children }: { isLoading: boolean; failed: boolean; isEmpty: boolean; children: ReactNode }) {
  const { t } = useTranslation('finance')
  if (isLoading) {
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">{t('shared.loading')}</span>
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }
  if (failed || isEmpty) {
    return (
      <Empty>
        <EmptyDescription>{t(failed ? 'shortages.loadFailed' : 'shortages.empty')}</EmptyDescription>
      </Empty>
    )
  }
  return <>{children}</>
}

/** The queue states first; otherwise the view toggle and its cards. */
function ShortageQueueContent({ shortages, onTransfer, onOrderReady, onAlreadyOrdered }: {
  shortages: ReturnType<typeof usePartsShortages>
  onTransfer: StartShortageTransfer
  onOrderReady: RegisterShortageOrder
  onAlreadyOrdered: (lines: AlreadyOrderedLine[]) => void
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const view: ShortageView = searchParams.get('view') === 'make' ? 'make' : 'vendor'
  const vendors = useVendors({ page: 1, pageSize: 100, filters: [] })
  const lines = shortages.data ?? []

  return (
    // `failed` is the first load only: a failed re-read keeps the list, and with it the vendor, costs and ticks the user entered.
    <ShortageQueueBody isLoading={shortages.isLoading} failed={shortages.isLoadingError} isEmpty={lines.length === 0}>
      <ViewToggle value={view} onChange={(next) => setSearchParams(next === 'make' ? { view: next } : {}, { replace: true })} />
      <ShortageCards view={view} shortages={lines} listedVendors={(vendors.data?.data ?? []).filter((vendor) => vendor.is_active !== false).map(toChoice)} vendorsLoading={vendors.isLoading} onTransfer={onTransfer} onOrderReady={onOrderReady} onAlreadyOrdered={onAlreadyOrdered} />
    </ShortageQueueBody>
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
  const [alreadyOrdered, setAlreadyOrdered] = useState<AlreadyOrderedLine[]>([])

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('shortages.title')}
      />
      <AlreadyOrderedNotice lines={alreadyOrdered} />
      <PartCancellationSection />
      <CounterPickupSection />
      <CounterDemandSection />
      <ShortageQueueContent shortages={shortages} onTransfer={startTransfer} onOrderReady={register} onAlreadyOrdered={setAlreadyOrdered} />
      {target ? <ShortageTransferDialog target={target} onClose={closeTransfer} /> : null}
    </div>
  )
}
