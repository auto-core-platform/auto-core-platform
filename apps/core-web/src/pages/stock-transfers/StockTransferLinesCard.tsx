import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type {
  ColumnFiltersState,
  PaginationState,
  SortingState,
} from '@tanstack/react-table'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useInventoryItem, useInventoryStockByLocation } from '@/api/inventory'
import type { StorageLocation } from '@/api/locations'
import type { StockTransfer } from '@/api/stock-transfers'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTablePaginationHidden } from '@/components/data-table/data-table-pagination'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatNumber } from '@/lib/format'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { defaultApproveQty, lineHasQtyDeviation } from './stock-transfer-detail-logic'
import type { TransferAccess } from './stock-transfer-detail-logic'
import { AvailabilityCell } from './StockTransferAvailability'
import { hasAvailability } from './stock-transfer-approval-shortfall'
import { buildShipSourceOptions, pickDefaultShipSource } from './ship-source-options'
import { shouldShowSourceBinDetails } from './stock-transfer-permissions'
import { outstandingQty, returningQty } from './stock-transfer-progress'
import type { TransferLineInputs, useTransferLabels } from './use-stock-transfer-detail'
import { useReceivePrefill } from './use-receive-prefill'
import { formatLocationLabel, locationDisplayName } from '@/lib/location-label'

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

/** Bins holding the line's article with their quantity; the preset bin stays selectable even without stock. */
function useShipSourceOptions({ line, ctx }: LineProps) {
  const stockQuery = useInventoryStockByLocation(line.catalogItemId)
  const { data: item } = useInventoryItem(line.catalogItemId)
  const defaultKey = (item?.default_locations ?? []).map((entry) => entry.location_id).join(',')
  const stocks = stockQuery.data
  const binIds = useMemo(() => new Set(ctx.bins.map((bin) => bin.id)), [ctx.bins])
  const options = useMemo(() => (stocks ? buildShipSourceOptions(stocks, binIds) : []), [stocks, binIds])
  const preset = line.sourceLocationId
  const presetBin = preset ? ctx.bins.find((bin) => bin.id === preset) : undefined
  const extra =
    presetBin && !options.some((option) => option.locationId === preset)
      ? [{ locationId: presetBin.id, code: presetBin.code, name: presetBin.name, available: null }]
      : []
  const defaultLocationId = stocks
    ? pickDefaultShipSource(options, defaultKey ? defaultKey.split(',') : [])
    : null
  return {
    options: [...options, ...extra],
    settled: Boolean(stocks),
    failed: stockQuery.isError,
    defaultLocationId,
  }
}

function ShipSourceSelect({ line, ctx, forApproval = false }: LineProps & { forApproval?: boolean }) {
  const { t } = useTranslation(['inventory'])
  const { bins, inputs } = ctx
  const { options, settled, failed, defaultLocationId } = useShipSourceOptions({ line, ctx })
  const chosen = inputs.sourceLocationByLine[line.id]
  const { setSourceLocation } = inputs

  useEffect(() => {
    if (!forApproval && !chosen && !line.sourceLocationId && defaultLocationId) {
      setSourceLocation(line.id, defaultLocationId)
    }
  }, [forApproval, chosen, line.id, line.sourceLocationId, defaultLocationId, setSourceLocation])

  const empty = settled && options.length === 0
  return (
    <Select
      value={chosen ?? line.sourceLocationId ?? undefined}
      onValueChange={(value) => setSourceLocation(line.id, value)}
    >
      <SelectTrigger className="h-11 w-full lg:h-8">
        <SelectValue
          placeholder={
            forApproval
              ? t('inventory:stockTransfers.detail.approveSourceBin')
              : empty
              ? t('inventory:stockTransfers.detail.noSourceStock')
              : t('inventory:stockTransfers.detail.confirmSourceBin')
          }
        />
      </SelectTrigger>
      <SelectContent>
        {failed
          ? binOptions(bins)
          : options.map((option) => (
              <SelectItem key={option.locationId} value={option.locationId}>
                {option.available === null
                  ? formatLocationLabel(option.code, option.name)
                  : t('inventory:stockTransfers.detail.sourceBinOption', {
                      code: option.code,
                      name: locationDisplayName(option.code, option.name),
                      qty: formatNumber(option.available),
                    })}
              </SelectItem>
            ))}
      </SelectContent>
    </Select>
  )
}

function ApproveQtyInput({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const { inputs } = ctx

  return (
    <Input
      className="h-11 w-24 lg:h-9"
      type="number"
      min="0"
      max={Number(line.requestedQty)}
      step="0.001"
      aria-label={t('inventory:stockTransfers.detail.approveQtyLabel', { part: line.sku ?? line.name ?? line.catalogItemId })}
      value={inputs.approveQtyByLine[line.id] ?? defaultApproveQty(line)}
      onChange={(event) => inputs.setApproveQty(line.id, event.target.value)}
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

/** Receive quantity and bin, pre-filled with the open quantity and the article's default bin (AUT-1283). */
function ReceiveFields({ line, ctx }: LineProps) {
  const { t } = useTranslation(['inventory'])
  const { bins, inputs } = ctx
  const issue = inputs.receiveIssues[line.id]
  useReceivePrefill(line, bins, inputs)

  return (
    <div className="space-y-2">
      <Input
        className="h-11 lg:h-9"
        type="number"
        min="0.001"
        step="0.001"
        placeholder={t('inventory:stockTransfers.detail.receiveQtyPlaceholder')}
        aria-invalid={issue?.qty || undefined}
        value={inputs.receiveQtyByLine[line.id] ?? ''}
        onChange={(event) => inputs.setReceiveQty(line.id, event.target.value)}
      />
      <FieldError text={issue?.qty ? t('inventory:stockTransfers.detail.receiveQtyRequired') : null} />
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
          <Input
            className="h-11 lg:h-9"
            type="number"
            min="0.001"
            step="0.001"
            placeholder={t('inventory:stockTransfers.detail.returnQtyPlaceholder')}
            value={inputs.returnQtyByLine[line.id] ?? ''}
            onChange={(event) => inputs.setReturnQty(line.id, event.target.value)}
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
          <ShipSourceSelect line={line} ctx={ctx} />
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
      {actions.ship ? <ShipSourceSelect line={line} ctx={ctx} /> : null}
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
] as const

function lineSearchText(line: TransferLine): string {
  return [
    line.sku,
    line.name,
    line.fromBinCode,
    line.fromBinName,
    line.toBinCode,
    line.toBinName,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

function buildLineColumns(
  t: InventoryT,
  ctx: LinesContext,
  isPhone: boolean,
): ColumnDef<TransferLine>[] {
  const quantityColumns: ColumnDef<TransferLine>[] = qtyColumns.map((column) => ({
    id: column.key,
    header: t(`stockTransfers.detail.columns.${column.key}`),
    cell: ({ row }) =>
      column.key === 'approved'
        ? <ApprovedQtyCell line={row.original} ctx={ctx} />
        : formatQty(row.original[column.field]),
    meta:
      column.key === 'requested'
        ? { numeric: true, mobile: 'trailing' as const }
        : { numeric: true },
  }))

  const columns: ColumnDef<TransferLine>[] = [
    {
      id: 'part',
      header: t('stockTransfers.detail.columns.part'),
      cell: ({ row }) => <PartCell line={row.original} ctx={ctx} />,
      meta: { mobile: 'title' as const },
    },
    ...quantityColumns,
    ...(ctx.transfer.lines.some(hasAvailability)
      ? [
          {
            id: 'available',
            header: t('stockTransfers.detail.columns.available'),
            cell: ({ row }: { row: { original: TransferLine } }) => (
              <AvailabilityCell line={row.original} transfer={ctx.transfer} />
            ),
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
      cell: ({ row }) => <SourceBinContent line={row.original} ctx={ctx} />,
      meta: { mobile: 'hidden' as const },
    },
    {
      id: 'destBin',
      header: t('stockTransfers.detail.columns.destBin'),
      cell: ({ row }) => <DestBinContent line={row.original} ctx={ctx} />,
      meta: { mobile: 'hidden' as const },
    },
  ]

  // On a phone each position is a stacked card: bins and controls go below the title instead of into columns.
  if (isPhone) {
    columns.push({
      id: 'lineDetails',
      header: '',
      cell: ({ row }) => <LinePhoneDetails line={row.original} ctx={ctx} />,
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
  const columns = buildLineColumns(t, ctx, isPhone)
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
      </CardContent>
    </Card>
  )
}
