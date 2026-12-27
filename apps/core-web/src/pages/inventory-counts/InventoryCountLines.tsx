import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { can } from '@/access/access'
import { flushSync } from 'react-dom'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { createInventoryCountLineRecountAction, createInventoryCountLineRecountPaletteActions } from '@/features/actions/inventory-count-actions'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { generatePath, Link } from 'react-router-dom'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useInventory } from '@/api/inventory'
import type { InventoryCount, InventoryCountEntry, InventoryCountLine, InventoryCountStatus } from '@/api/inventory-counts'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { localizedQuantityText, parseQuantityText, quantityInputProps, useQuantityReason } from '@/components/inventory/quantity-field'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime, formatNumber } from '@/lib/format'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { isAssumedZero, lineDifference, lineDifferenceValue, movedSinceOpen, pageOfLines, sortLines, valuationApplies, type LineFilter, type LineSort } from './inventory-count-logic'
import { useOpenAddLineWithItem } from './InventoryCountAddLineControl'
import { InventoryCountDifferenceSummary } from './InventoryCountDifferenceSummary'
import { RecountCheckbox, RecountSelectionBar, useRecountSelection, type RecountSelection } from './InventoryCountRecountSelection'
import { InventoryCountSessionTime, parseSessionCountedAt } from './InventoryCountSessionTime'
import { QueuedLineMark } from './InventoryCountEntryQueueNotice'
import type { QueuedCountEntry, SubmitOutcome } from './inventory-count-entry-queue'
import { findScannedLines, linesWithHeld, useQuantityFieldScan, type QuantityScanFlow } from './inventory-count-quantity-scan'

type LineActions = {
  canEnter: boolean
  isWriting: boolean
  onEnter: (line: InventoryCountLine, quantity: number, countedAt?: string) => Promise<SubmitOutcome>
  /** Quantities of this count that the server does not have yet. */
  queued: readonly QueuedCountEntry[]
  isImplausible: (lineId: string) => boolean
  count: Pick<InventoryCount, 'id' | 'status' | 'countNumber'> & { openedAt?: string | null }
  canRequestRecount: boolean
  onRequestRecount: (lineIds: string[]) => Promise<unknown>
}

/** What the list does around a line's quantity entry. */
type EntryFlow = Omit<QuantityScanFlow, 'isImplausible'> & {
  onSubmitting: (lineId: string) => void
  onEntered: (lineId: string) => void
}

function Stat({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium tabular-nums" data-testid={testId}>
        {value}
      </dd>
    </div>
  )
}

function entrySource(entry: InventoryCountEntry, t: TFunction<'inventory'>): string {
  if (entry.assumedZero) return t('inventoryCounts.detail.sourceAssumedZero')
  return entry.installationId ? t('inventoryCounts.detail.sourceScanner') : t('inventoryCounts.detail.sourceWeb')
}

function EntryTrail({ entries }: { entries: InventoryCountEntry[] }) {
  const { t } = useTranslation('inventory')
  return (
    <ol className="space-y-1 text-sm" aria-label={t('inventoryCounts.detail.trail')}>
      {entries.map((entry) => {
        const hasDistinctEntryTime =
          entry.createdAt != null &&
          Math.abs(new Date(entry.createdAt).getTime() - new Date(entry.countedAt).getTime()) >= 1000
        return (
          <li key={entry.id} className="flex flex-wrap gap-x-3 gap-y-0.5" data-testid="inventory-count-entry">
            <span className="font-medium tabular-nums">{formatNumber(entry.quantity)}</span>
            <span>{entry.countedByUserName ?? t('inventoryCounts.detail.unknownCounter')}</span>
            <span className="text-muted-foreground" data-testid="inventory-count-entry-counted-at">
              {hasDistinctEntryTime
                ? t('inventoryCounts.detail.countedAtTime', { date: formatDateTime(entry.countedAt) })
                : formatDateTime(entry.countedAt)}
            </span>
            {hasDistinctEntryTime ? (
              <span className="text-muted-foreground" data-testid="inventory-count-entry-created-at">
                {t('inventoryCounts.detail.enteredAtTime', { date: formatDateTime(entry.createdAt) })}
              </span>
            ) : null}
            <span className="text-muted-foreground" data-testid={entry.assumedZero ? 'inventory-count-entry-assumed-zero' : undefined}>
              {entrySource(entry, t)}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** The typed count of one line: the number to book, or why it cannot be. No reason while the field is empty (one per row would be noise). */
function useCountedQuantity(text: string, line: Pick<InventoryCountLine, 'id' | 'unit'>) {
  const { i18n } = useTranslation()
  const reasonOf = useQuantityReason()
  const plain = localizedQuantityText(text, i18n.language)
  const issue = reasonOf(plain, { unit: line.unit, rule: 'nonNegative' })
  return {
    quantity: issue ? null : parseQuantityText(plain),
    reason: plain ? issue : null,
    reasonId: `inventory-count-quantity-reason-${line.id}`,
  }
}

/** Puts the cursor (back) into the field, but never pulls it out of another one the counter has moved to. */
function focusUnlessElsewhere(field: HTMLInputElement | null) {
  const active = document.activeElement
  if (active === document.body || field?.form?.contains(active)) field?.focus()
}

function EntryForm({ line, actions, flow }: { line: InventoryCountLine; actions: LineActions; flow: EntryFlow }) {
  const { t } = useTranslation(['inventory', 'common'])
  const [value, setValue] = useState('')
  const field = useCountedQuantity(value, line)
  const inputRef = useRef<HTMLInputElement>(null)
  const scan = useQuantityFieldScan(line, setValue, { ...flow, isImplausible: actions.isImplausible })

  const submit = async () => {
    const { quantity } = field
    if (quantity === null) {
      toast.error(t('inventory:inventoryCounts.detail.invalidQuantity'))
      return
    }
    const typed = value
    const details = { sku: line.sku, location: line.locationCode, quantity: formatNumber(quantity) }
    // The queue holds the quantity from here on, so the field is free for the next one.
    setValue('')
    scan.submitStarted()
    flow.onSubmitting(line.id)
    try {
      const outcome = await actions.onEnter(line, quantity)
      if (scan.submitSaved(outcome === 'saved')) {
        toast.warning(t('inventory:inventoryCounts.detail.confirmImplausible', details))
        focusUnlessElsewhere(inputRef.current)
        return
      }
      if (outcome === 'saved') toast.success(t('inventory:inventoryCounts.detail.entered', details))
      else toast.warning(t('inventory:inventoryCounts.queue.kept', details))
      flow.onEntered(line.id)
    } catch (error: unknown) {
      scan.submitFailed()
      setValue((current) => current || typed)
      toast.error(getErrorMessage(error, t('inventory:inventoryCounts.errors.entryFailed')))
    }
  }

  return (
    <form
      className="flex items-start gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Input
        ref={inputRef}
        onKeyDown={scan.onKeyDown}
        onBlur={scan.onBlur}
        data-count-quantity
        autoComplete="off"
        {...quantityInputProps({ text: value, reason: field.reason, reasonId: field.reasonId })}
        className="min-h-11 w-28"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        aria-label={t('inventory:inventoryCounts.detail.countedAria', { sku: line.sku, location: line.locationCode })}
      />
      <div className="flex min-w-0 flex-col gap-1">
        <Button
          type="submit"
          className="min-h-11"
          disabled={actions.isWriting || Boolean(field.reason)}
          aria-describedby={disabledReasonDescribedBy(field.reasonId, field.reason)}
        >
          {t('inventory:inventoryCounts.detail.enter')}
        </Button>
        <DisabledReason id={field.reasonId} reason={field.reason} />
      </div>
    </form>
  )
}

function RecountButton({ line, actions }: { line: InventoryCountLine; actions: LineActions }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const action = useMemo(() => createInventoryCountLineRecountAction(t), [t])
  const context = useRecountContext(actions.onRequestRecount)
  return (
    <RegistryActionButton
      action={action}
      record={line}
      runContext={context}
      access={access}
      showIcon={false}
      className="min-h-11"
      disabled={actions.isWriting}
      aria-label={t('inventoryCounts.detail.requestRecountAria', { sku: line.sku, location: line.locationCode })}
    />
  )
}

/** Recount run context: failures surface as a toast, the line list stays as it is. */
function useRecountContext(onRequestRecount: LineActions['onRequestRecount']) {
  const { t } = useTranslation('inventory')
  return useMemo(
    () => ({
      requestRecount: (lineId: string) => {
        onRequestRecount([lineId]).catch((error: unknown) => {
          toast.error(getErrorMessage(error, t('inventoryCounts.errors.recountFailed')))
        })
      },
    }),
    [onRequestRecount, t],
  )
}

/** Cmd+K entries for the visible lines of a completed count. */
function usePublishRecountPaletteActions(lines: readonly InventoryCountLine[], actions: LineActions) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const definitions = useMemo(
    () => createInventoryCountLineRecountPaletteActions(t, actions.canRequestRecount ? lines : []),
    [t, lines, actions.canRequestRecount],
  )
  const records = useMemo(() => [actions.count], [actions.count])
  const context = useRecountContext(actions.onRequestRecount)
  usePublishMountedRecordActions('inventory_count', records, definitions, context, access, actions.count.countNumber)
}

/** Server-flagged count far off the expected quantity (without naming it, so blind counts stay blind); counters learn how to confirm. */
function ImplausibleNotice({ implausible, canEnter }: { implausible: boolean; canEnter: boolean }) {
  const { t } = useTranslation('inventory')
  if (!implausible) return null
  return (
    <div className="text-sm" data-testid="inventory-count-implausible" role="status">
      <p className="font-medium text-warning">{t('inventoryCounts.detail.implausibleBadge')}</p>
      {canEnter ? <p className="text-muted-foreground">{t('inventoryCounts.detail.implausibleConfirm')}</p> : null}
    </div>
  )
}

/** Value of the difference with its source; "unvalued" only where the server values differences (completed, posted). */
function ValueStat({ line, valued }: { line: InventoryCountLine; valued: boolean }) {
  const { t } = useTranslation('inventory')
  const value = lineDifferenceValue(line)
  const unvalued = valued && (lineDifference(line) ?? 0) !== 0 && line.unitCost == null
  const source = line.unitCostSource ? ` · ${t(`inventoryCounts.detail.valueSource.${line.unitCostSource}`)}` : ''
  const text = value != null ? `${formatCurrency(value)}${source}` : unvalued ? t('inventoryCounts.detail.unvalued') : t('shared.emDash')
  return <Stat label={t('inventoryCounts.detail.value')} value={text} testId="inventory-count-value" />
}

/** Marks lines that were not in the snapshot: added in the web app or on the scanner. */
function AddedMark({ line }: { line: Pick<InventoryCountLine, 'addedOnWeb' | 'addedOnScanner'> }) {
  const { t } = useTranslation('inventory')
  if (!line.addedOnWeb && !line.addedOnScanner) return null
  return (
    <p className="text-sm font-medium text-muted-foreground" data-testid="inventory-count-added">
      {line.addedOnWeb ? t('inventoryCounts.detail.addedWeb') : t('inventoryCounts.detail.addedScanner')}
    </p>
  )
}

/** Another stocktake already booked this bin after it was counted: posting is blocked until the line is counted again. */
function AlreadyBookedMark({ line }: { line: InventoryCountLine }) {
  const { t } = useTranslation('inventory')
  if (!line.alreadyBookedByCountNumber) return null
  return (
    <p className="text-sm font-medium text-destructive" data-testid="inventory-count-already-booked">
      {t('inventoryCounts.detail.alreadyBooked', { number: line.alreadyBookedByCountNumber })}
    </p>
  )
}

/** AUT-2368: the line's current 0 was assumed when completing, nobody counted it. */
function AssumedZeroMark({ line }: { line: InventoryCountLine }) {
  const { t } = useTranslation('inventory')
  if (!isAssumedZero(line)) return null
  return (
    <p className="text-sm font-medium text-warning" data-testid="inventory-count-assumed-zero-badge">
      {t('inventoryCounts.detail.assumedZeroBadge')}
    </p>
  )
}

/** Posted lines with a booked difference link to the item's stock ledger, where the posting is referenced by the count number. */
function LedgerLink({ line, status }: { line: InventoryCountLine; status: InventoryCountStatus }) {
  const { t } = useTranslation('inventory')
  if (status !== 'POSTED' || (lineDifference(line) ?? 0) === 0) return null
  return (
    <Link
      to={generatePath(APP_ROUTE_PATHS.inventoryLedger, { itemId: line.catalogItemId })}
      className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-2 hover:underline"
      data-testid="inventory-count-ledger-link"
    >
      {t('inventoryCounts.detail.viewPosting')}
    </Link>
  )
}

/** Static class names, so Tailwind sees them. */
function statColumns(count: number): string {
  if (count === 3) return 'sm:grid-cols-3'
  return count === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-5'
}

function LineStats({ line, valued }: { line: InventoryCountLine; valued: boolean }) {
  const { t } = useTranslation('inventory')
  // AUT-3137: the difference value gives the purchase price away.
  const showValues = can(useAccess(), 'stock.cost.read')
  const dash = t('shared.emDash')
  const difference = lineDifference(line)
  return (
    <dl className={`grid grid-cols-2 gap-3 ${statColumns(3 + (line.onHandAtCount == null ? 0 : 1) + (showValues ? 1 : 0))}`}>
        <Stat
          label={t('inventoryCounts.detail.expected')}
          value={line.expectedQtySnapshot == null ? t('inventoryCounts.detail.hidden') : formatNumber(line.expectedQtySnapshot)}
          testId="inventory-count-expected"
        />
        {line.onHandAtCount == null ? null : (
          <Stat label={t('inventoryCounts.detail.onHandAtCount')} value={formatNumber(line.onHandAtCount)} testId="inventory-count-on-hand" />
        )}
        <Stat label={t('inventoryCounts.detail.counted')} value={line.countedQty == null ? dash : formatNumber(line.countedQty)} />
        <Stat
          label={t('inventoryCounts.detail.difference')}
          value={difference == null ? dash : formatNumber(difference, { signDisplay: 'exceptZero' })}
          testId="inventory-count-difference"
        />
        {showValues ? <ValueStat line={line} valued={valued} /> : null}
    </dl>
  )
}

function TrailToggle({ entries }: { entries: InventoryCountEntry[] }) {
  const { t } = useTranslation('inventory')
  if (entries.length === 0) return null
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="min-h-11 px-2">
          {t('inventoryCounts.detail.showTrail', { count: entries.length })}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <EntryTrail entries={entries} />
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Lines in staging totes name the workshop order holding the tote, with a direct link. */
function StagingOrderMark({ line }: { line: Pick<InventoryCountLine, 'stagingOrderId' | 'stagingOrderNumber'> }) {
  const { t } = useTranslation('inventory')
  if (!line.stagingOrderId || !line.stagingOrderNumber) return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="inventory-count-staging-order">
      {t('inventoryCounts.detail.stagingToteForOrderPrefix')}{' '}
      <Link
        to={generatePath(APP_ROUTE_PATHS.workshopOrderDetail, { id: line.stagingOrderId })}
        className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
        data-testid="inventory-count-staging-order-link"
      >
        {line.stagingOrderNumber}
      </Link>
    </p>
  )
}

const lineCardClass = (active: boolean) => `space-y-3 rounded-md border p-3 ${active ? 'border-primary ring-2 ring-primary/40' : 'border-border'}`
const activeAttr = (active: boolean) => (active ? 'true' : undefined)

function LineCard({ line, actions, valued, active, flow, selection }: { line: InventoryCountLine; actions: LineActions; valued: boolean; active: boolean; flow: EntryFlow; selection: RecountSelection }) {
  const { t } = useTranslation('inventory')
  const moved = movedSinceOpen(line)
  return (
    <li
      className={lineCardClass(active)}
      data-testid="inventory-count-line"
      data-line-id={line.id}
      aria-current={activeAttr(active)}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="font-medium">
          {line.sku} <span className="font-normal text-muted-foreground">{line.itemName}</span>
        </p>
        <p className="text-sm text-muted-foreground">{line.locationCode}</p>
      </div>
      <StagingOrderMark line={line} />
      <AddedMark line={line} />
      <AlreadyBookedMark line={line} />
      <AssumedZeroMark line={line} />
      <LineStats line={line} valued={valued} />
      <LedgerLink line={line} status={actions.count.status} />
      {moved == null ? null : (
        <p className="text-sm text-muted-foreground" data-testid="inventory-count-moved">
          {t('inventoryCounts.detail.movedSinceOpen', { delta: formatNumber(moved, { signDisplay: 'exceptZero' }) })}
        </p>
      )}
      {line.movedBetweenCountAndEntry != null && Number(line.movedBetweenCountAndEntry) !== 0 ? (
        <p className="text-sm font-medium text-warning" data-testid="inventory-count-moved-between">
          {t('inventoryCounts.detail.movedBetweenCountAndEntry', { delta: formatNumber(line.movedBetweenCountAndEntry, { signDisplay: 'exceptZero' }) })}
        </p>
      ) : null}
      {line.recountRequested ? (
        <p className="text-sm font-medium text-warning" data-testid="inventory-count-recount-badge">
          {t(actions.count.status === 'POSTED' ? 'inventoryCounts.detail.recountSkippedBadge' : 'inventoryCounts.detail.recountBadge')}
        </p>
      ) : null}
      <ImplausibleNotice implausible={line.implausible} canEnter={actions.canEnter} />
      <QueuedLineMark lineId={line.id} queued={actions.queued} />
      {actions.canRequestRecount ? (
        <div className="flex flex-wrap items-center gap-3">
          <RecountCheckbox line={line} selection={selection} />
          <RecountButton line={line} actions={actions} />
        </div>
      ) : null}
      {actions.canEnter ? <EntryForm line={line} actions={actions} flow={flow} /> : null}
      <TrailToggle entries={line.entries} />
    </li>
  )
}

/** Scanner flow: Enter picks the single match (or the arrow-selected one) and focuses its quantity field. */
function useScanSearch(rows: readonly InventoryCountLine[], listRef: RefObject<HTMLUListElement | null>, searchRef: RefObject<HTMLInputElement | null>) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const scannedId = useRef<string | null>(null)
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (rows.length < 2) return
      event.preventDefault()
      const index = rows.findIndex((row) => row.id === activeId)
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActiveId(rows[(index + step + rows.length) % rows.length].id)
      return
    }
    if (event.key !== 'Enter') return
    event.preventDefault()
    const target = rows.length === 1 ? rows[0] : rows.find((row) => row.id === activeId)
    focusLine(target?.id)
  }
  /** False when the line is not on screen. */
  const focusLine = (lineId: string | undefined) => {
    const field = listRef.current?.querySelector<HTMLInputElement>(`[data-line-id="${lineId}"] input[data-count-quantity]`)
    scannedId.current = field && lineId ? lineId : null
    field?.focus()
    return !!field
  }
  /** A scan that names exactly one line on screen goes to its field, anything else to the search field. */
  const focusScanned = (found: readonly InventoryCountLine[]) => {
    if (found.length === 1 && focusLine(found[0].id)) return
    searchRef.current?.focus()
  }
  /** True once, for the entry of the line the scan flow focused; entries made elsewhere in the list keep search, page and focus. */
  const consumeScan = (lineId: string) => {
    const scanned = scannedId.current === lineId
    scannedId.current = null
    return scanned
  }
  return { activeId: rows.length > 1 ? activeId : null, resetActive: () => setActiveId(null), consumeScan, focusScanned, onKeyDown }
}

const SORTS: readonly LineSort[] = ['default', 'value']
const FILTERS: readonly LineFilter[] = ['all', 'differences', 'uncounted', 'recount', 'implausible']

function PageNav({ view, onPage }: { view: { page: number; pageCount: number }; onPage: (page: number) => void }) {
  const { t } = useTranslation('inventory')
  if (view.pageCount <= 1) return null
  return (
    <div className="flex items-center justify-between gap-2">
      <button type="button" className="inline-flex min-h-11 items-center rounded-md border border-input px-4 text-sm hover:bg-muted/50 disabled:pointer-events-none disabled:opacity-50" disabled={view.page === 0} onClick={() => onPage(view.page - 1)}>
        {t('inventoryCounts.detail.previous')}
      </button>
      <span className="text-sm text-muted-foreground" data-testid="inventory-count-page">
        {t('inventoryCounts.detail.pageOf', { page: view.page + 1, total: view.pageCount })}
      </span>
      <button type="button" className="inline-flex min-h-11 items-center rounded-md border border-input px-4 text-sm hover:bg-muted/50 disabled:pointer-events-none disabled:opacity-50" disabled={view.page >= view.pageCount - 1} onClick={() => onPage(view.page + 1)}>
        {t('inventoryCounts.detail.next')}
      </button>
    </div>
  )
}

/** When the search finds no line in this count, looks up the tenant catalog and offers adding a known part. */
function NotInCountPrompt({ search, lines, canEnter }: { search: string; lines: readonly InventoryCountLine[]; canEnter: boolean }) {
  const { t } = useTranslation('inventory')
  const openAddLine = useOpenAddLineWithItem()
  const trimmed = search.trim()
  const enabled = canEnter && trimmed.length > 0
  const { data, isFetching } = useInventory({ search: trimmed, pageSize: 5 }, { enabled })
  const lineItemIds = useMemo(() => new Set(lines.map((line) => line.catalogItemId)), [lines])
  const unlisted = useMemo(() => (data?.data ?? []).filter((item) => !lineItemIds.has(item.id)), [data?.data, lineItemIds])
  if (!enabled || isFetching || unlisted.length === 0) return null
  return (
    <div className="space-y-2 rounded-md border border-border bg-muted/40 p-3 text-sm" role="status" data-testid="inventory-count-not-in-count">
      <p className="font-medium">{t('inventoryCounts.detail.notInCount')}</p>
      <ul className="divide-y divide-border">
        {unlisted.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="flex min-h-11 w-full items-center justify-between gap-2 px-2 py-2 text-left text-sm hover:bg-muted/50"
              onClick={() => openAddLine({ id: item.id, sku: item.sku, name: item.name, unit: item.unit })}
            >
              <span className="min-w-0 truncate">
                <span className="font-medium">{item.sku}</span> <span className="text-muted-foreground">{item.name}</span>
              </span>
              <span className="shrink-0 font-medium text-primary">{t('inventoryCounts.detail.addMissingLine')}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}


function LinesToolbar({
  search,
  searchRef,
  onSearchChange,
  onSearchKeyDown,
  filter,
  onFilterChange,
  sort,
  onSortChange,
  valued,
}: {
  search: string
  searchRef: RefObject<HTMLInputElement | null>
  onSearchChange: (value: string) => void
  onSearchKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  filter: LineFilter
  onFilterChange: (filter: LineFilter) => void
  sort: LineSort
  onSortChange: (sort: LineSort) => void
  valued: boolean
}) {
  const { t } = useTranslation('inventory')
  // AUT-3137: sorting by value gives the purchase price away.
  const sortable = can(useAccess(), 'stock.cost.read') && valued
  return (
    <div className="flex flex-wrap gap-2">
      <Input data-list-filter
        ref={searchRef}
        className="min-h-11 min-w-0 flex-1"
        value={search}
        onKeyDown={onSearchKeyDown}
        onChange={(event) => onSearchChange(event.target.value)}
        placeholder={t('inventoryCounts.detail.searchPlaceholder')}
        aria-label={t('inventoryCounts.detail.searchPlaceholder')}
      />
      <Select value={filter} onValueChange={(next) => onFilterChange(next as LineFilter)}>
        <SelectTrigger className="min-h-11 w-full sm:w-52" aria-label={t('inventoryCounts.detail.filter')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FILTERS.map((value) => (
            <SelectItem key={value} value={value}>
              {t(`inventoryCounts.detail.filters.${value}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {sortable ? (
        <Select value={sort} onValueChange={(next) => onSortChange(next as LineSort)}>
          <SelectTrigger className="min-h-11 w-full sm:w-52" aria-label={t('inventoryCounts.detail.sort')} data-testid="inventory-count-sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`inventoryCounts.detail.sorts.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  )
}


function LinesList({
  rows,
  listRef,
  actions,
  valued,
  activeId,
  flow,
  selection,
  emptyHint,
}: {
  rows: readonly InventoryCountLine[]
  listRef: RefObject<HTMLUListElement | null>
  actions: LineActions
  valued: boolean
  activeId: string | null
  flow: EntryFlow
  selection: RecountSelection
  emptyHint: ReactNode
}) {
  const { t } = useTranslation('inventory')
  if (rows.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{t('inventoryCounts.detail.noMatches')}</p>
        {emptyHint}
      </div>
    )
  }
  return (
    <ul ref={listRef} className="space-y-3">
      {rows.map((line) => (
        <LineCard key={line.id} line={line} actions={actions} valued={valued} active={line.id === activeId} flow={flow} selection={selection} />
      ))}
    </ul>
  )
}

function useSessionLineActions(actions: LineActions, countedAtInput: string): LineActions {
  const countedAt = parseSessionCountedAt(countedAtInput)
  return useMemo<LineActions>(
    () => ({
      ...actions,
      onEnter: (line, quantity) => actions.onEnter(line, quantity, countedAt),
    }),
    [actions, countedAt],
  )
}

/** The page of lines on screen. A held line (its entry is still open) stays although the filter no longer matches it. */
function useVisibleLines(lines: readonly InventoryCountLine[], { search, filter, sort, page }: { search: string; filter: LineFilter; sort: LineSort; page: number }) {
  const [heldId, setHeldId] = useState<string | null>(null)
  const matching = useMemo(() => sortLines(linesWithHeld(lines, search, filter, heldId), sort), [lines, search, filter, sort, heldId])
  const view = useMemo(() => pageOfLines(matching, page), [matching, page])
  return { view, setHeldId }
}

/** One page of lines at a time, with search and a differences / uncounted filter, so a site-wide count stays usable. */
export function InventoryCountLines({
  lines,
  status,
  actions,
  filter,
  onFilterChange,
}: {
  lines: InventoryCountLine[]
  status: InventoryCountStatus
  actions: LineActions
  filter: LineFilter
  onFilterChange: (filter: LineFilter) => void
}) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [sort, setSort] = useState<LineSort>('default')
  const [countedAtInput, setCountedAtInput] = useState('')
  const sessionActions = useSessionLineActions(actions, countedAtInput)
  const valued = valuationApplies(status)
  const { view, setHeldId } = useVisibleLines(lines, { search, filter, sort, page })
  usePublishRecountPaletteActions(view.rows, sessionActions)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const scan = useScanSearch(view.rows, listRef, searchRef)
  const selection = useRecountSelection(lines, status)
  const showSearch = (value: string) => {
    setSearch(value)
    setPage(0)
    scan.resetActive()
  }
  const backToSearch = (lineId: string) => {
    setHeldId(null)
    if (!scan.consumeScan(lineId)) return
    showSearch('')
    searchRef.current?.focus()
  }
  const moveToScan = (code: string) => {
    // Rendered at once, so the position's field exists when it gets the focus.
    flushSync(() => showSearch(code))
    scan.focusScanned(findScannedLines(lines, code))
  }
  const entryFlow: EntryFlow = {
    onSubmitting: setHeldId,
    onEntered: backToSearch,
    isKnownCode: (code) => findScannedLines(lines, code).length > 0,
    moveToScan,
  }
  return (
    <div className="space-y-3">
      {valued && <InventoryCountDifferenceSummary lines={lines} />}
      {actions.canEnter && <InventoryCountSessionTime value={countedAtInput} onChange={setCountedAtInput} openedAt={actions.count.openedAt} />}
      <RecountSelectionBar lines={lines} count={actions.count} selection={selection} visible={actions.canRequestRecount} onRequestRecount={actions.onRequestRecount} disabled={actions.isWriting} />
      <LinesToolbar
        search={search}
        searchRef={searchRef}
        onSearchChange={showSearch}
        onSearchKeyDown={scan.onKeyDown}
        filter={filter}
        onFilterChange={(next) => {
          onFilterChange(next)
          setPage(0)
        }}
        sort={sort}
        onSortChange={(next) => {
          setSort(next)
          setPage(0)
        }}
        valued={valued}
      />
      <LinesList
        rows={view.rows}
        listRef={listRef}
        actions={sessionActions}
        valued={valued}
        activeId={scan.activeId}
        flow={entryFlow}
        selection={selection}
        emptyHint={<NotInCountPrompt search={search} lines={lines} canEnter={actions.canEnter} />}
      />
      <PageNav view={view} onPage={setPage} />
    </div>
  )
}
