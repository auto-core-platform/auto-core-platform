import { createContext, useContext, useMemo, useState } from 'react'
import type { ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type {
  ColumnFiltersState,
  PaginationState,
  SortingState,
} from '@tanstack/react-table'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { StorageLocation } from '@/api/locations'
import type { StockTransfer } from '@/api/stock-transfers'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTablePaginationHidden } from '@/components/data-table/data-table-pagination'
import { InfoHint } from '@/components/ui/info-hint'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatNumber } from '@/lib/format'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { approveQtyIssue, bookingQtyIssue, defaultApproveQty, lineHasQtyDeviation } from './stock-transfer-detail-logic'
import type { TransferAccess } from './stock-transfer-detail-logic'
import { TransferQtyInput } from './TransferQtyInput'
import { AvailabilityCell } from './StockTransferAvailability'
import { hasAvailability } from './stock-transfer-approval-shortfall'
import { ShipSourceSelect, SplitSummary } from './ShipSourceField'
import { ShipLineFields } from './ShipLineFields'
import { shouldShowSourceBinDetails } from './stock-transfer-permissions'
import { lostQty, missingQty, outstandingQty, returningQty } from './stock-transfer-progress'
import type { TransferLineInputs, useTransferLabels } from './use-stock-transfer-detail'
import { useReceivePrefill } from './use-receive-prefill'
import { formatLocationLabel } from '@/lib/location-label'

type TransferLine = StockTransfer['lines'][number]
type InventoryT = TFunction<'inventory'>

interface LinesContext {
  transfer: StockTransfer
  access: TransferAccess
  memberSiteIds: Set<string>
  labels: ReturnType<typeof useTransferLabels>
  bins: StorageLocation[]
  inputs: TransferLineInputs
}

interface LineProps {
  line: TransferLine
  ctx: LinesContext
}

/**
 * The cells read the live state from here, so the column definitions can stay the same between renders:
 * new cell functions remount every cell, and a field being typed into loses the focus.
 */
const LinesLiveContext = createContext<LinesContext | null>(null)

/** Call it outside of `buildLineColumns`: that runs again whenever a language file is loaded, which changes `t`. */
function liveCell(Cell: ComponentType<LineProps>) {
  return function LiveCell({ row }: { row: { original: TransferLine } }) {
    return <Cell line={row.original} ctx={useContext(LinesLiveContext)!} />
  }
}

function AvailableContent({ line, ctx }: LineProps) {
  return <AvailabilityCell line={line} transfer={ctx.transfer} />
}

function formatQty(value: string) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? formatNumber(parsed) : value
}

/** The controls a line gets; desktop and phone render exactly this set. */
function lineActionsFor(line: TransferLine, access: TransferAccess) {
  const hasOutstanding = outstandingQty(line) > 0
  return {
    approve: access.canApprove,
    approveSource: access.showApproveSourceBin,
    ship: access.showShipControls && Number(line.approvedQty) > 0,
    receive: access.showReceiveControls && hasOutstanding,
    returnQty: access.canReturn && hasOutstanding,
  }
}

/** Server-resolved bin label ("CODE — Name"); null when the API sent no code. */
function binLabel(code: string | null | undefined, name: string | null | undefined) {
  if (!code) return null
  return name ? formatLocationLabel(code, name) : code
}

/** Line bin for display: the code the API resolved, else the caller's own bin list, else the raw id. */
function binText({
  t,
  code,
  name,
  locationId,
  labels,
}: {
  t: InventoryT
  code: string | null | undefined
  name: string | null | undefined
  locationId: string | null
  labels: LinesContext['labels']
}): string {
  return (
    binLabel(code, name) ??
    labels.locationLabelById.get(locationId ?? '') ??
    locationId ??
    t('shared.emDash')
  )
}

function SourceBinText({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const { transfer, memberSiteIds, labels } = ctx
  const visible = shouldShowSourceBinDetails(
    transfer.fromSiteId,
    memberSiteIds,
    line.sourceLocationId,
  )
  if (!visible) return <>{t('inventory:shared.emDash')}</>
  if (line.sourceBins) return <SplitSummary bins={line.sourceBins} />
  return (
    <>
      {binText({
        t,
        code: line.fromBinCode,
        name: line.fromBinName,
        locationId: line.sourceLocationId,
        labels,
      })}
    </>
  )
}

function DestBinText({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  return (
    <>
      {binText({
        t,
        code: line.toBinCode,
        name: line.toBinName,
        locationId: line.destLocationId,
        labels: ctx.labels,
      })}
    </>
  )
}

function binOptions(bins: StorageLocation[]) {
  return bins.map((location) => (
    <SelectItem key={location.id} value={location.id}>
      {formatLocationLabel(location.code, location.name)}
    </SelectItem>
  ))
}

function ApproveQtyInput({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const { inputs } = ctx
  const value = inputs.approveQtyByLine[line.id] ?? defaultApproveQty(line)

  return (
    <TransferQtyInput
      className="h-11 w-24 lg:h-9"
      aria-label={t('inventory:stockTransfers.detail.approveQtyLabel', { part: line.sku ?? line.name ?? line.catalogItemId })}
      value={value}
      onValueChange={(next) => inputs.setApproveQty(line.id, next)}
      issue={approveQtyIssue(value, line)}
      max={line.requestedQty}
      errorId={`approve-qty-error-${line.id}`}
    />
  )
}

/** Approved quantity: an input while the request is open, afterwards the value, flagged when below the request. */
function ApprovedQtyCell({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  if (lineActionsFor(line, ctx.access).approve) return <ApproveQtyInput line={line} ctx={ctx} />
  if (!lineHasQtyDeviation(ctx.transfer, line)) return <>{formatQty(line.approvedQty)}</>
  return (
    <span className="inline-flex flex-col items-end">
      <span className="font-medium text-warning">{formatQty(line.approvedQty)}</span>
      <span className="text-xs text-warning">{t('inventory:stockTransfers.detail.partialApproval')}</span>
    </span>
  )
}

function FieldError({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <p role="alert" className="text-xs text-destructive">
      {text}
    </p>
  )
}

function ReceiveDestination({ line, ctx, invalid }: LineProps & { invalid: boolean }) {
  const { t } = useTranslation(['inventory'])
  const { bins, inputs } = ctx
  if (line.destLocationId) {
    return (
      <div className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground lg:min-h-8">
        <span>{t('inventory:stockTransfers.detail.destinationFixed')}</span>
        <InfoHint label={t('inventory:stockTransfers.detail.destinationFixedAria')}>
          {t('inventory:stockTransfers.detail.destinationFixedHint')}
        </InfoHint>
      </div>
    )
  }
  return (
    <Select
      value={inputs.destLocationByLine[line.id]}
      onValueChange={(value) => inputs.setDestLocation(line.id, value)}
    >
      <SelectTrigger className="h-11 w-full lg:h-8" aria-invalid={invalid || undefined}>
        <SelectValue placeholder={t('inventory:stockTransfers.detail.destinationBin')} />
      </SelectTrigger>
      <SelectContent>{binOptions(bins)}</SelectContent>
    </Select>
  )
}

/** The typed receive quantity; a refused entry is explained here, a missing one once receive was tried. */
function ReceiveQtyField({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const { inputs } = ctx
  const missing = inputs.receiveIssues[line.id]?.qty
  const qty = inputs.receiveQtyByLine[line.id] ?? ''
  const issue = bookingQtyIssue(qty, line.unit)

  return (
    <>
      <TransferQtyInput
        className="h-11 lg:h-9"
        placeholder={t('inventory:stockTransfers.detail.receiveQtyPlaceholder')}
        aria-invalid={missing || undefined}
        value={qty}
        onValueChange={(next) => inputs.setReceiveQty(line.id, next)}
        issue={issue}
        errorId={`receive-qty-error-${line.id}`}
      />
      <FieldError text={missing && !issue ? t('inventory:stockTransfers.detail.receiveQtyRequired') : null} />
    </>
  )
}

/** Receive quantity and bin, pre-filled with the open quantity and the article's default bin (AUT-1283). */
function ReceiveFields({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const { bins, inputs } = ctx
  const issue = inputs.receiveIssues[line.id]
  useReceivePrefill(line, bins, inputs)

  return (
    <div className="space-y-2">
      <ReceiveQtyField line={line} ctx={ctx} />
      <ReceiveDestination line={line} ctx={ctx} invalid={Boolean(issue?.dest)} />
      <FieldError text={issue?.dest ? t('inventory:stockTransfers.detail.destinationBinRequired') : null} />
    </div>
  )
}

function ReceiveReturnControls({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const { access, inputs } = ctx
  const actions = lineActionsFor(line, access)

  return (
    <>
      {actions.receive ? <ReceiveFields line={line} ctx={ctx} /> : null}
      {actions.returnQty ? (
        <div className="mt-3 space-y-1 border-t border-dashed pt-2">
          <p className="text-xs font-medium text-muted-foreground">
            {t('inventory:stockTransfers.detail.returnSection')}
          </p>
          <TransferQtyInput
            className="h-11 lg:h-9"
            placeholder={t('inventory:stockTransfers.detail.returnQtyPlaceholder')}
            value={inputs.returnQtyByLine[line.id] ?? ''}
            onValueChange={(next) => inputs.setReturnQty(line.id, next)}
            issue={bookingQtyIssue(inputs.returnQtyByLine[line.id] ?? '', line.unit)}
            errorId={`return-qty-error-${line.id}`}
          />
        </div>
      ) : null}
    </>
  )
}

function SourceBinContent({ line, ctx }: LineProps) {
  const actions = lineActionsFor(line, ctx.access)

  return (
    <>
      <SourceBinText line={line} ctx={ctx} />
      {actions.ship ? (
        <div className="mt-2">
          <ShipLineFields line={line} ctx={ctx} />
        </div>
      ) : null}
      {actions.approveSource && !line.sourceLocationId ? (
        <div className="mt-2">
          <ShipSourceSelect line={line} ctx={ctx} forApproval />
        </div>
      ) : null}
    </>
  )
}

function DestBinContent({ line, ctx }: LineProps) {
  const actions = lineActionsFor(line, ctx.access)

  return (
    <>
      <DestBinText line={line} ctx={ctx} />
      {actions.receive || actions.returnQty ? (
        <div className="mt-2">
          <ReceiveReturnControls line={line} ctx={ctx} />
        </div>
      ) : null}
    </>
  )
}

/** Phone summary line of the active control set, flagged when the approval is below the request. */
function PhoneSummary({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const actions = lineActionsFor(line, ctx.access)
  const hasControls = actions.ship || actions.receive || actions.returnQty || actions.approve
  const deviation = lineHasQtyDeviation(ctx.transfer, line)
  if (!hasControls && !deviation) return null

  return (
    <p className={deviation ? 'text-sm font-medium text-warning' : 'text-sm text-muted-foreground'}>
      <span>{hasControls ? phoneSummary(t, line, actions) : approvedSummary(t, line)}</span>
      {deviation ? <span>{` · ${t('inventory:stockTransfers.detail.partialApproval')}`}</span> : null}
    </p>
  )
}

/** Phone quantities: approve input and summary. */
function PhoneQtyBlock({ line, ctx }: LineProps) {
  return (
    <>
      {lineActionsFor(line, ctx.access).approve ? <ApproveQtyInput line={line} ctx={ctx} /> : null}
      <PhoneSummary line={line} ctx={ctx} />
    </>
  )
}

function approvedSummary(t: InventoryT, line: TransferLine) {
  return t('stockTransfers.detail.summary.approved', { qty: formatQty(line.approvedQty) })
}

function phoneSummary(t: InventoryT, line: TransferLine, actions: ReturnType<typeof lineActionsFor>) {
  if (actions.approve) {
    return t('stockTransfers.detail.summary.requested', { qty: formatQty(line.requestedQty) })
  }
  if (actions.ship) return approvedSummary(t, line)
  return t('stockTransfers.detail.summary.shippedOutstanding', {
    shipped: formatQty(line.shippedQty),
    outstanding: formatNumber(outstandingQty(line)),
  })
}

/**
 * Phone card body: both bins (labelled, wrapping by words so long labels never widen the page) and, below them,
 * the per-line controls with the quantities they act on.
 */
function LinePhoneDetails({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const actions = lineActionsFor(line, ctx.access)
  return (
    <div className="space-y-2">
      <dl className="space-y-1 text-sm">
        {(['sourceBin', 'destBin'] as const).map((key) => (
          <div key={key}>
            <dt className="text-xs text-muted-foreground">{t(`inventory:stockTransfers.detail.columns.${key}`)}</dt>
            <dd className="break-words">
              {key === 'sourceBin' ? <SourceBinText line={line} ctx={ctx} /> : <DestBinText line={line} ctx={ctx} />}
            </dd>
          </div>
        ))}
        {hasAvailability(line) ? (
          <div>
            <dt className="text-xs text-muted-foreground">{t('inventory:stockTransfers.detail.columns.available')}</dt>
            <dd>
              <AvailabilityCell line={line} transfer={ctx.transfer} />
            </dd>
          </div>
        ) : null}
      </dl>
      <PhoneQtyBlock line={line} ctx={ctx} />
      {actions.ship ? <ShipLineFields line={line} ctx={ctx} /> : null}
      {actions.approveSource && !line.sourceLocationId ? (
        <ShipSourceSelect line={line} ctx={ctx} forApproval />
      ) : null}
      {actions.receive || actions.returnQty ? <ReceiveReturnControls line={line} ctx={ctx} /> : null}
    </div>
  )
}

/** What a return left behind: goods on the way back, goods held as damaged, the part that was delivered instead. */
function ReturnNotes({ line }: { line: TransferLine }) {
  const { t } = useTranslation(['inventory'])
  const notes = [
    returningQty(line) > 0
      ? t('inventory:stockTransfers.detail.returningNote', { qty: formatNumber(returningQty(line)) })
      : null,
    Number(line.blockedQty ?? 0) > 0
      ? t('inventory:stockTransfers.detail.blockedNote', { qty: formatQty(line.blockedQty) })
      : null,
    line.wrongItemNote
      ? t('inventory:stockTransfers.detail.wrongItemFound', { item: line.wrongItemNote })
      : null,
  ].filter(Boolean)
  return notes.map((note) => (
    <div key={note} className="break-words text-xs font-medium text-warning">
      {note}
    </div>
  ))
}

function PartCell({ line, ctx }: LineProps) {
  const lineError = ctx.inputs.lineError?.lineId === line.id ? ctx.inputs.lineError : null
  return (
    <div className="min-w-0" data-line-error={lineError ? 'true' : undefined}>
      <div className="break-words font-medium">{line.sku ?? line.catalogItemId}</div>
      {line.name ? <div className="break-words text-xs text-muted-foreground">{line.name}</div> : null}
      <ReturnNotes line={line} />
      {lineError ? (
        <p role="alert" className="mt-1 break-words text-sm font-medium text-destructive">
          {lineError.text}
        </p>
      ) : null}
    </div>
  )
}

function OutstandingCell({ line }: { line: TransferLine }) {
  const outstanding = outstandingQty(line)
  return (
    <span className={outstanding > 0 ? 'font-semibold text-warning' : undefined} data-testid="outstanding-qty">
      {formatNumber(outstanding)}
    </span>
  )
}

const qtyColumns = [
  { key: 'requested', field: 'requestedQty' },
  { key: 'approved', field: 'approvedQty' },
  { key: 'shipped', field: 'shippedQty' },
  { key: 'received', field: 'receivedQty' },
  { key: 'returned', field: 'returnedQty' },
  // AUT-3542: only shown once a line has something under clarification or written off.
  { key: 'missing', field: 'missingQty' },
  { key: 'lost', field: 'lostQty' },
] as const

function usedQtyColumns(showMissing: boolean, showLost: boolean) {
  return qtyColumns.filter(
    (column) => (column.key !== 'missing' || showMissing) && (column.key !== 'lost' || showLost),
  )
}

function lineSearchText(line: TransferLine): string {
  return [
    line.sku,
    line.name,
    line.fromBinCode,
    line.fromBinName,
    line.toBinCode,
    line.toBinName,
    ...(line.sourceBins ?? []).map((bin) => bin.code),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

const LIVE_CELLS = {
  part: liveCell(PartCell),
  approved: liveCell(ApprovedQtyCell),
  available: liveCell(AvailableContent),
  sourceBin: liveCell(SourceBinContent),
  destBin: liveCell(DestBinContent),
  phoneDetails: liveCell(LinePhoneDetails),
}

function buildLineColumns(
  t: InventoryT,
  showAvailability: boolean,
  isPhone: boolean,
  showMissing: boolean,
  showLost: boolean,
): ColumnDef<TransferLine>[] {
  const quantityColumns: ColumnDef<TransferLine>[] = usedQtyColumns(showMissing, showLost).map((column) => ({
    id: column.key,
    header: t(`stockTransfers.detail.columns.${column.key}`),
    cell: column.key === 'approved' ? LIVE_CELLS.approved : ({ row }) => formatQty(row.original[column.field]),
    meta:
      column.key === 'requested'
        ? { numeric: true, mobile: 'trailing' as const }
        : { numeric: true },
  }))

  const columns: ColumnDef<TransferLine>[] = [
    {
      id: 'part',
      header: t('stockTransfers.detail.columns.part'),
      cell: LIVE_CELLS.part,
      meta: { mobile: 'title' as const },
    },
    ...quantityColumns,
    ...(showAvailability
      ? [
          {
            id: 'available',
            header: t('stockTransfers.detail.columns.available'),
            cell: LIVE_CELLS.available,
            meta: { mobile: 'hidden' as const },
          } satisfies ColumnDef<TransferLine>,
        ]
      : []),
    {
      id: 'outstanding',
      header: t('stockTransfers.detail.columns.outstanding'),
      cell: ({ row }) => <OutstandingCell line={row.original} />,
      meta: { numeric: true, mobile: 'hidden' as const },
    },
    {
      id: 'sourceBin',
      header: t('stockTransfers.detail.columns.sourceBin'),
      cell: LIVE_CELLS.sourceBin,
      meta: { mobile: 'hidden' as const },
    },
    {
      id: 'destBin',
      header: t('stockTransfers.detail.columns.destBin'),
      cell: LIVE_CELLS.destBin,
      meta: { mobile: 'hidden' as const },
    },
  ]

  // On a phone each position is a stacked card: bins and controls go below the title instead of into columns.
  if (isPhone) {
    columns.push({
      id: 'lineDetails',
      header: '',
      cell: LIVE_CELLS.phoneDetails,
      meta: { mobile: 'details' as const },
    })
  }

  return columns
}

/** Position cards up to tablet width (768 to 1023 px): the receive fields stay reachable without sideways scrolling. */
const TABLET_LIST_BELOW = 1024

interface StockTransferLinesCardProps extends Omit<LinesContext, 'bins'> {
  locations: StorageLocation[]
}

export function StockTransferLinesCard({ locations, ...rest }: StockTransferLinesCardProps) {
  const { t } = useTranslation(['inventory'])
  const isPhone = useIsBelowWidth(TABLET_LIST_BELOW)
  const ctx = { ...rest, bins: locations.filter((location) => location.type === 'bin') }
  const showAvailability = ctx.transfer.lines.some(hasAvailability)
  const showMissing = ctx.transfer.lines.some((line) => missingQty(line) > 0)
  const showLost = ctx.transfer.lines.some((line) => lostQty(line) > 0)
  const columns = useMemo(
    () => buildLineColumns(t, showAvailability, isPhone, showMissing, showLost),
    [t, showAvailability, isPhone, showMissing, showLost],
  )
  const [globalFilter, setGlobalFilter] = useState('')
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  const [sorting, setSorting] = useState<SortingState>([])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 25 })

  const search = globalFilter.trim().toLowerCase()
  const visibleLines = search
    ? ctx.transfer.lines.filter((line) => lineSearchText(line).includes(search))
    : ctx.transfer.lines

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">
          {t('inventory:stockTransfers.detail.linesTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <LinesLiveContext.Provider value={ctx}>
          <DataTablePaginationHidden>
            <DataTable
              columns={columns}
              data={visibleLines}
              pageCount={1}
              listBelowWidth={TABLET_LIST_BELOW}
              pageSizeOptions={[]}
              columnFilters={columnFilters}
              setColumnFilters={setColumnFilters}
              globalFilter={globalFilter}
              setGlobalFilter={setGlobalFilter}
              sorting={sorting}
              setSorting={setSorting}
              pagination={pagination}
              setPagination={setPagination}
            />
          </DataTablePaginationHidden>
        </LinesLiveContext.Provider>
      </CardContent>
    </Card>
  )
}
