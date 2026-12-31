import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { usePartsShortages } from '@/api/parts-requisitions'
import { usePurchaseOrders } from '@/api/purchase-orders'
import { useVendors } from '@/api/vendors'
import { PageHeader } from '@/components/layout/PageHeader'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { PartsShortage } from '@/api/types'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PartCancellationsCard } from '@/features/part-cancellations/PartCancellationsCard'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { OtherBrandDialog } from '@/features/vendor-brand/OtherBrandDialog'
import { CounterDemandSection, CounterPickupSection } from '@/features/counter-parts/CounterDemandSections'
import type { AlreadyOrderedLine } from './already-ordered'
import { AlreadyOrderedNotice } from './AlreadyOrderedNotice'
import { PartsDemandFilter } from './PartsDemandFilter'
import { emptyDemandText, visibleShortages } from './shortage-filter'
import { groupShortagesByMake, groupShortagesByVendor, shortageGroupKey, suggestVendors, vendorPool, type VendorChoice } from './shortage-groups'
import { RefillQueue } from './RefillQueue'
import { ShortageGroupCard } from './ShortageGroupCard'
import { ShortageTransferDialog } from './ShortageTransferDialog'
import { usePartsDemandParams, type PartsDemandParams, type ShortageView } from './use-parts-demand-params'
import { useShortageOrder, type ShortageOrder } from './use-shortage-order'
import { useShortageOrderEntries, useShortageReservePalette, type RegisterShortageOrder } from './use-shortage-reserve'
import { useShortageSelection, type ShortageSelection } from './use-shortage-selection'
import { useShortageTransferTarget, type StartShortageTransfer } from './use-shortage-transfer'
import { toChoice } from './use-shortage-vendor'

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
function ShortageCards({ view, allShortages, shortages, selection, listedVendors, vendorsLoading, onTransfer, onOrderReady, order }: {
  view: ShortageView
  /** Also the lines the filter hides: the vendor proposals must not change while typing. */
  allShortages: PartsShortage[]
  /** The visible lines; only these are in a card, so only these can be ordered. */
  shortages: PartsShortage[]
  selection: ShortageSelection
  /** First page of the vendor list; the cards search the rest on the server (AUT-2782). */
  listedVendors: VendorChoice[]
  vendorsLoading: boolean
  onTransfer: StartShortageTransfer
  onOrderReady: RegisterShortageOrder
  order: ShortageOrder
}) {
  const { t } = useTranslation('finance')
  const drafts = usePurchaseOrders({ page: 1, pageSize: 100, sortField: 'createdAt', sortDirection: 'desc', filters: [{ field: 'status', value: 'DRAFT' }] })
  const shared = { selection, onTransfer, onOrderReady, order, drafts: drafts.data?.data ?? [] }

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
          vendor={selection.makeVendor(key) ?? null}
          onVendorChange={(vendor) => selection.setMakeVendor(key, vendor)}
        />
      )
    })
  }

  // Proposals need the vendor list; grouping while it loads would move every line a moment later.
  if (vendorsLoading) return null
  const vendors = vendorPool(listedVendors, allShortages, selection.movedVendors)
  const suggestions = suggestVendors(allShortages, vendors)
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
function ShortageQueueBody({ isLoading, failed, emptyText, children }: {
  isLoading: boolean
  failed: boolean
  /** Why no line is shown; null while there are lines. */
  emptyText: ReturnType<typeof emptyDemandText> | null
  children: ReactNode
}) {
  const { t } = useTranslation('finance')
  if (isLoading) {
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">{t('shared.loading')}</span>
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }
  const text = failed ? 'shortages.loadFailed' : emptyText
  if (text) {
    return (
      <Empty>
        <EmptyDescription>{t(text)}</EmptyDescription>
      </Empty>
    )
  }
  return <>{children}</>
}

/** The cached list may be older than the order: only a fresh answer may say that the order lacks no part (AUT-4406). */
function queueState(shortages: ReturnType<typeof usePartsShortages>, orderId: string | null) {
  const orderNotListed = orderId !== null && !shortages.data?.some((shortage) => shortage.workshopOrderId === orderId)
  return {
    isLoading: shortages.isLoading || (orderNotListed && shortages.isFetching && !shortages.isFetchedAfterMount),
    // Without an order `failed` is the first load only: a failed re-read keeps the list, and with it the vendor, costs and ticks the user entered.
    failed: shortages.isLoadingError || (orderNotListed && shortages.isError),
  }
}

/** The queue states first; otherwise the view toggle and its cards. */
function ShortageQueueContent({ shortages, visible, params, onTransfer, onOrderReady, onAlreadyOrdered }: {
  shortages: ReturnType<typeof usePartsShortages>
  visible: PartsShortage[]
  params: PartsDemandParams
  onTransfer: StartShortageTransfer
  onOrderReady: RegisterShortageOrder
  onAlreadyOrdered: (lines: AlreadyOrderedLine[]) => void
}) {
  // Kept here and not in the cards: a search without a match must not lose what the user entered.
  const selection = useShortageSelection(params.orderId)
  const order = useShortageOrder(onAlreadyOrdered)
  const vendors = useVendors({ page: 1, pageSize: 100, filters: [] })
  const lines = shortages.data ?? []

  return (
    <>
      <ShortageQueueBody {...queueState(shortages, params.orderId)} emptyText={visible.length === 0 ? emptyDemandText(lines, params) : null}>
        <ViewToggle value={params.view} onChange={params.setView} />
        <ShortageCards view={params.view} allShortages={lines} shortages={visible} selection={selection} listedVendors={(vendors.data?.data ?? []).filter((vendor) => vendor.is_active !== false).map(toChoice)} vendorsLoading={vendors.isLoading} onTransfer={onTransfer} onOrderReady={onOrderReady} order={order} />
      </ShortageQueueBody>
      <OtherBrandDialog brand={order.otherBrand} actionId={ENTITY_ACTION_IDS.purchaseOrderCreate} />
    </>
  )
}

/** Open part requests of workshop orders, ordered per vendor (AUT-2781) or vehicle make (AUT-1575). */
function DemandQueue() {
  // The badge in the menu keeps this list in the cache: read it again whenever the page opens.
  const shortages = usePartsShortages(true, undefined, 'always')
  const params = usePartsDemandParams()
  const { orderId, search } = params
  const visible = useMemo(() => visibleShortages(shortages.data ?? [], { orderId, search }), [shortages.data, orderId, search])
  const { target, startTransfer, closeTransfer } = useShortageTransferTarget()
  const { orders, register } = useShortageOrderEntries()
  useShortageReservePalette(visible, startTransfer, orders)
  const [alreadyOrdered, setAlreadyOrdered] = useState<AlreadyOrderedLine[]>([])

  return (
    <div className="space-y-6">
      <AlreadyOrderedNotice lines={alreadyOrdered} />
      {/* Opened from an order, the page is only about its parts. */}
      {orderId ? null : (
        <>
          <PartCancellationsCard />
          <CounterPickupSection />
        </>
      )}
      <PartsDemandFilter params={params} orderNumber={shortages.data?.find((shortage) => shortage.workshopOrderId === orderId)?.workshopOrderNumber} />
      {orderId ? null : <CounterDemandSection search={search} />}
      <ShortageQueueContent shortages={shortages} visible={visible} params={params} onTransfer={startTransfer} onOrderReady={register} onAlreadyOrdered={setAlreadyOrdered} />
      {target ? <ShortageTransferDialog target={target} onClose={closeTransfer} /> : null}
    </div>
  )
}

/** Parts to buy: what jobs and counter orders lack, and stock below its minimum (`?tab=refill`, AUT-3142). */
export default function PartsShortageQueue() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab') === 'refill' ? 'refill' : 'demand'

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('shortages.title')}
      />
      <Tabs value={tab} onValueChange={(next) => setSearchParams(next === 'refill' ? { tab: next } : {}, { replace: true })}>
        <TabsList aria-label={t('shortages.title')}>
          <TabsTrigger value="demand">{t('shortages.tabDemand')}</TabsTrigger>
          <TabsTrigger value="refill">{t('shortages.refill.tab')}</TabsTrigger>
        </TabsList>
        <TabsContent value="demand" className="mt-4">
          <DemandQueue />
        </TabsContent>
        <TabsContent value="refill" className="mt-4 space-y-6">
          <RefillQueue />
        </TabsContent>
      </Tabs>
    </div>
  )
}
