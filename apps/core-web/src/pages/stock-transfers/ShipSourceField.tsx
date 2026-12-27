import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useInventoryItem, useInventoryStockByLocation } from '@/api/inventory'
import type { StorageLocation } from '@/api/locations'
import type { StockTransfer } from '@/api/stock-transfers'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatNumber, formatQuantityInput } from '@/lib/format'
import { normalizeGermanQuantity } from '@/lib/german-quantity'
import { formatLocationLabel, locationDisplayName } from '@/lib/location-label'
import {
  buildShipSourceOptions,
  isSplitValid,
  pickDefaultShipSource,
  splitAssigned,
  suggestShipSplit,
  type ShipSourceOption,
  type SplitRow,
} from './ship-source-options'
import { bookingQtyIssue } from './stock-transfer-detail-logic'
import { TransferQtyInput } from './TransferQtyInput'
import type { TransferLineInputs } from './use-stock-transfer-detail'

interface ShipSourceProps {
  line: StockTransfer['lines'][number]
  ctx: { transfer: Pick<StockTransfer, 'id'>; bins: StorageLocation[]; inputs: TransferLineInputs }
}

/** "3 aus A01, 2 aus A02". */
export function SplitSummary({ bins }: { bins: Array<{ code: string; quantity: string }> }) {
  const { t } = useTranslation(['inventory'])
  return (
    <span className="break-words">
      {bins
        .map((bin) =>
          t('inventory:stockTransfers.detail.split.part', {
            qty: formatNumber(Number(bin.quantity)),
            code: bin.code,
          }),
        )
        .join(', ')}
    </span>
  )
}

/** Bins holding the line's article with their quantity; the preset bin stays selectable even without stock. */
function useShipSourceOptions({ line, ctx }: ShipSourceProps) {
  const stockQuery = useInventoryStockByLocation(line.catalogItemId)
  const { data: item } = useInventoryItem(line.catalogItemId)
  const defaultKey = (item?.default_locations ?? []).map((entry) => entry.location_id).join(',')
  const stocks = stockQuery.data
  const binIds = useMemo(() => new Set(ctx.bins.map((bin) => bin.id)), [ctx.bins])
  const transferId = ctx.transfer.id
  const options = useMemo(
    () => (stocks ? buildShipSourceOptions(stocks, binIds, transferId) : []),
    [stocks, binIds, transferId],
  )
  const preset = line.sourceLocationId
  const presetBin = preset ? ctx.bins.find((bin) => bin.id === preset) : undefined
  const extra =
    presetBin && !options.some((option) => option.locationId === preset)
      ? [{ locationId: presetBin.id, code: presetBin.code, name: presetBin.name, available: null }]
      : []
  const needed = Number(line.approvedQty)
  return {
    options: [...options, ...extra],
    settled: Boolean(stocks),
    failed: stockQuery.isError,
    defaultLocationId: stocks
      ? pickDefaultShipSource(options, defaultKey ? defaultKey.split(',') : [], needed)
      : null,
    suggestion: suggestShipSplit(options, needed, preset),
  }
}

function OptionItems({ options }: { options: ShipSourceOption[] }) {
  const { t } = useTranslation(['inventory'])
  return options.map((option) => (
    <SelectItem key={option.locationId} value={option.locationId}>
      {option.available === null
        ? formatLocationLabel(option.code, option.name)
        : t('inventory:stockTransfers.detail.sourceBinOption', {
            code: option.code,
            name: locationDisplayName(option.code, option.name),
            qty: formatNumber(option.available),
          })}
    </SelectItem>
  ))
}

function binsAsOptions(bins: StorageLocation[]): ShipSourceOption[] {
  return bins.map((bin) => ({ locationId: bin.id, code: bin.code, name: bin.name, available: null }))
}

export function ShipSourceSelect({
  line,
  ctx,
  forApproval = false,
}: ShipSourceProps & { forApproval?: boolean }) {
  const { t } = useTranslation(['inventory'])
  const { bins, inputs } = ctx
  const { options, settled, failed, defaultLocationId, suggestion } = useShipSourceOptions({ line, ctx })
  const chosen = inputs.sourceLocationByLine[line.id]
  const { setSourceLocation } = inputs
  const presettable = !forApproval && !chosen && !line.sourceLocationId && !suggestion

  useEffect(() => {
    if (presettable && defaultLocationId) setSourceLocation(line.id, defaultLocationId)
  }, [presettable, line.id, defaultLocationId, setSourceLocation])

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
        <OptionItems options={failed ? binsAsOptions(bins) : options} />
      </SelectContent>
    </Select>
  )
}

interface SplitEditorProps {
  line: ShipSourceProps['line']
  rows: SplitRow[]
  options: ShipSourceOption[]
  onChange: (rows: SplitRow[]) => void
}

/** Bin and quantity per row; the person can change, add and remove bins. */
function SplitEditor({ line, rows, options, onChange }: SplitEditorProps) {
  const { t } = useTranslation(['inventory'])
  const used = new Set(rows.map((row) => row.locationId))
  const update = (index: number, patch: Partial<SplitRow>) =>
    onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)))
  const complete = isSplitValid(rows, line.approvedQty, line.sourceLocationId)
  const codeOf = (locationId: string) =>
    options.find((option) => option.locationId === locationId)?.code ?? ''

  return (
    <div className="min-w-48 space-y-2" data-testid="ship-split">
      {rows.map((row, index) => (
        <div key={index} className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <Select value={row.locationId || undefined} onValueChange={(locationId) => update(index, { locationId })}>
              <SelectTrigger
                className="h-11 w-full lg:h-8"
                aria-label={t('inventory:stockTransfers.detail.split.binLabel', { number: index + 1 })}
              >
                {/* The bin code only: name and stock are in the list, the row is narrow. */}
                <SelectValue placeholder={t('inventory:stockTransfers.detail.split.pickBin')}>
                  {codeOf(row.locationId) || undefined}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <OptionItems
                  options={options.filter(
                    (option) => option.locationId === row.locationId || !used.has(option.locationId),
                  )}
                />
              </SelectContent>
            </Select>
          </div>
          <div className="w-20 shrink-0">
            <TransferQtyInput
              className="h-11 lg:h-8"
              aria-label={t('inventory:stockTransfers.detail.split.qtyLabel', { number: index + 1 })}
              value={row.quantity}
              onValueChange={(quantity) => update(index, { quantity })}
              issue={bookingQtyIssue(row.quantity, line.unit)}
              errorId={`split-qty-error-${line.id}-${index}`}
            />
          </div>
          {rows.length > 1 && row.locationId !== line.sourceLocationId ? (
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 shrink-0 lg:h-8 lg:w-8"
              data-action-exempt="ui-state"
              aria-label={t('inventory:stockTransfers.detail.split.remove', { number: index + 1 })}
              onClick={() => onChange(rows.filter((_, at) => at !== index))}
            >
              <X className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
      ))}
      {complete ? (
        <p className="text-xs text-muted-foreground" data-testid="ship-split-summary">
          <SplitSummary
            bins={rows.map((row) => ({ code: codeOf(row.locationId), quantity: normalizeGermanQuantity(row.quantity) }))}
          />
        </p>
      ) : (
        <p role="alert" className="text-xs text-destructive">
          {t('inventory:stockTransfers.detail.split.assigned', {
            assigned: formatNumber(splitAssigned(rows)),
            requested: formatNumber(Number(line.approvedQty)),
          })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {options.some((option) => !used.has(option.locationId)) ? (
          <Button
            variant="outline"
            size="sm"
            className="max-lg:min-h-11"
            data-action-exempt="ui-state"
            onClick={() => onChange([...rows, { locationId: '', quantity: '' }])}
          >
            {t('inventory:stockTransfers.detail.split.add')}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="max-lg:min-h-11"
          data-action-exempt="ui-state"
          onClick={() => onChange([])}
        >
          {t('inventory:stockTransfers.detail.split.single')}
        </Button>
      </div>
    </div>
  )
}

/** Source of a line being shipped: one bin, or (AUT-3547) a split over several, proposed when one is not enough. */
export function ShipSourceField({ line, ctx }: ShipSourceProps) {
  const { t } = useTranslation(['inventory'])
  const { inputs } = ctx
  const { options, suggestion } = useShipSourceOptions({ line, ctx })
  const rows = inputs.splitByLine[line.id]
  const chosen = inputs.sourceLocationByLine[line.id]
  const { setSplit } = inputs
  const proposal = rows === undefined && !chosen ? suggestion : null
  const proposalKey = proposal ? JSON.stringify(proposal) : ''

  useEffect(() => {
    if (proposalKey) setSplit(line.id, JSON.parse(proposalKey) as SplitRow[])
  }, [proposalKey, line.id, setSplit])

  if (rows?.length) {
    return <SplitEditor line={line} rows={rows} options={options} onChange={(next) => setSplit(line.id, next)} />
  }
  const first = chosen ?? line.sourceLocationId ?? ''
  return (
    <div className="space-y-1">
      <ShipSourceSelect line={line} ctx={ctx} />
      {options.length > 1 ? (
        <Button
          variant="ghost"
          size="sm"
          className="max-lg:min-h-11"
          data-action-exempt="ui-state"
          onClick={() =>
            setSplit(
              line.id,
              suggestion ?? [
                { locationId: first, quantity: formatQuantityInput(line.approvedQty) },
                { locationId: '', quantity: '' },
              ],
            )
          }
        >
          {t('inventory:stockTransfers.detail.split.start')}
        </Button>
      ) : null}
    </div>
  )
}
