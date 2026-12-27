import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatNumber } from '@/lib/format'
import { normalizeGermanQuantity, parseGermanQuantity } from '@/lib/german-quantity'
import { quantityIssue, quantityInputProps } from '@/components/inventory/quantity-field'
import { exceedsAvailable } from './stock-transfer-availability'
import { nextActiveIndex, resolveEnterPick, transferQtyInputId } from './stock-transfer-part-combobox'
import { formatLocationLabel } from '@/lib/location-label'

/** Largest quantity the API accepts per line (Decimal(10,3)). */
export const TRANSFER_MAX_QTY = 9_999_999.999

function transferMaxQtyLabel(): string {
  return formatNumber(TRANSFER_MAX_QTY, { maximumFractionDigits: 3 })
}

export type DraftLine = {
  catalogItemId: string
  sku: string
  name: string
  requestedQty: string
  /** Unit of the part; decides whole pieces vs. decimals. Unknown until the part search delivered it. */
  unit?: string
  sourceLocationId?: string
}

type Site = { id: string; name: string; code: string }
type SourceBin = { id: string; code: string; name: string }
type PartResult = { id: string; sku: string; name: string; unit?: string }

function draftQtyIssue(line: DraftLine) {
  return quantityIssue(normalizeGermanQuantity(line.requestedQty), { unit: line.unit, rule: 'positive' })
}

/** First reason the draft cannot be submitted, as a message; null when it can. */
export function transferDraftBlocker(
  fromSiteId: string,
  toSiteId: string,
  lines: DraftLine[],
  t: TFunction<['inventory', 'common']>,
): string | null {
  if (!fromSiteId || !toSiteId) return t('inventory:stockTransfers.create.selectBothSites')
  if (fromSiteId === toSiteId) return t('inventory:stockTransfers.create.sitesMustDiffer')
  if (lines.length === 0) return t('inventory:stockTransfers.create.addAtLeastOneLine')
  return null
}

/** Translated reason of the first line whose quantity cannot be requested; null when all are fine. */
export function transferQuantityReason(lines: DraftLine[], t: TFunction<['inventory', 'common']>): string | null {
  for (const line of lines) {
    const issue = draftQtyIssue(line)
    if (issue) return t(`inventory:quantityField.${issue}`)
    if (parseGermanQuantity(line.requestedQty) > TRANSFER_MAX_QTY) {
      return t('inventory:stockTransfers.create.qtyAboveMax', { max: transferMaxQtyLabel() })
    }
  }
  return null
}

/** Request lines for the API; throws with a message when a quantity is not a positive number. */
export function toTransferPayloadLines(lines: DraftLine[], showSourceBin: boolean, t: TFunction<['inventory', 'common']>) {
  return lines.map((line) => {
    const requestedQty = parseGermanQuantity(line.requestedQty)
    if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
      throw new Error(t('inventory:stockTransfers.create.invalidQuantityForSku', { sku: line.sku }))
    }
    if (requestedQty > TRANSFER_MAX_QTY) {
      throw new Error(t('inventory:stockTransfers.create.qtyAboveMax', { max: transferMaxQtyLabel() }))
    }

    return {
      catalogItemId: line.catalogItemId,
      requestedQty,
      ...(showSourceBin && line.sourceLocationId ? { sourceLocationId: line.sourceLocationId } : {}),
    }
  })
}

export function SiteSelect({
  id,
  label,
  placeholder,
  value,
  onChange,
  sites,
  error,
}: {
  id: string
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  sites: Site[]
  error?: string
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {sites.map((site) => (
            <SelectItem key={site.id} value={site.id}>
              {site.name} ({site.code})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

type AvailabilityMap = Map<string, number> | undefined

function PartResults({
  isSearching,
  results,
  sourceAvailable,
  destAvailable,
  activeIndex,
  onPick,
}: {
  isSearching: boolean
  results: PartResult[]
  sourceAvailable: AvailabilityMap
  destAvailable: AvailabilityMap
  activeIndex: number
  onPick: (item: PartResult) => void
}) {
  const { t } = useTranslation(['inventory', 'common'])

  if (isSearching) {
    return <p className="px-3 py-2 text-sm text-muted-foreground">{t('inventory:shared.searching')}</p>
  }
  if (results.length === 0) {
    return (
      <p className="px-3 py-2 text-sm text-muted-foreground">
        {t('inventory:stockTransfers.create.noMatchingParts')}
      </p>
    )
  }

  return (
    <div role="listbox" aria-label={t('inventory:stockTransfers.create.partResultsAria')}>
      {results.map((item, index) => (
    <button
      key={item.id}
      type="button"
      tabIndex={-1}
      id={`transfer-part-option-${item.id}`}
      role="option"
      aria-selected={index === activeIndex}
      className={`flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 px-3 py-2 text-left text-sm hover:bg-muted/50 ${index === activeIndex ? 'bg-muted' : ''}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(item)}
    >
      <span className="font-medium">{item.sku}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.name}</span>
      <span className="flex gap-3 text-xs text-muted-foreground">
        {sourceAvailable ? (
          <span data-testid={`part-source-stock-${item.sku}`}>
            {t('inventory:stockTransfers.create.availableAtSource', { qty: sourceAvailable.get(item.id) ?? 0 })}
          </span>
        ) : null}
        {destAvailable ? (
          <span>{t('inventory:stockTransfers.create.availableAtDest', { qty: destAvailable.get(item.id) ?? 0 })}</span>
        ) : null}
      </span>
    </button>
      ))}
    </div>
  )
}

/** Enter that arrived while results were still loading; taken over as soon as they are in. */
function usePartCombobox({
  query,
  isSearching,
  results,
  onPick,
}: {
  query: string
  isSearching: boolean
  results: PartResult[]
  onPick: (item: PartResult) => void
}) {
  const [activeIndex, setActiveIndex] = useState(-1)
  const pendingEnter = useRef(false)

  const resultKey = results.map((item) => item.id).join(',')
  useEffect(() => {
    setActiveIndex(-1)
  }, [query, resultKey])

  useEffect(() => {
    pendingEnter.current = false
  }, [query])

  useEffect(() => {
    if (!pendingEnter.current || isSearching) return
    pendingEnter.current = false
    const item = resolveEnterPick(results, -1, query)
    if (item) onPick(item)
  }, [isSearching, results, query, onPick])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (query.trim().length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((current) => nextActiveIndex(current, event.key as 'ArrowDown' | 'ArrowUp', results.length))
      return
    }
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (isSearching) {
      pendingEnter.current = true
      return
    }
    const item = resolveEnterPick(results, activeIndex, query)
    if (item) onPick(item)
  }

  return { activeIndex, onKeyDown }
}

export function PartSearch({
  query,
  onQueryChange,
  isSearching,
  results,
  sourceAvailable,
  destAvailable,
  onPick,
}: {
  query: string
  onQueryChange: (value: string) => void
  isSearching: boolean
  results: PartResult[]
  sourceAvailable: AvailabilityMap
  destAvailable: AvailabilityMap
  onPick: (item: PartResult) => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { activeIndex, onKeyDown } = usePartCombobox({ query, isSearching, results, onPick })
  const open = query.trim().length > 0
  const activeItem = !isSearching ? results[activeIndex] : undefined

  return (
    <div className="mt-4 space-y-2">
      <Label htmlFor="transfer-part-search">{t('inventory:stockTransfers.create.addParts')}</Label>
      <Input
        id="transfer-part-search"
        data-list-filter
        role="combobox"
        aria-label={t('inventory:stockTransfers.create.addParts')}
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls="transfer-part-listbox"
        aria-activedescendant={activeItem ? `transfer-part-option-${activeItem.id}` : undefined}
        autoComplete="off"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={t('inventory:stockTransfers.create.searchPartsPlaceholder')}
      />
      {open ? (
        <div
          id="transfer-part-listbox"
          className="max-h-40 overflow-y-auto rounded-md border border-border"
        >
          <PartResults
            isSearching={isSearching}
            results={results}
            sourceAvailable={sourceAvailable}
            destAvailable={destAvailable}
            activeIndex={activeIndex}
            onPick={onPick}
          />
        </div>
      ) : null}
    </div>
  )
}

export function DraftLineRow({
  line,
  showSourceBin,
  sourceBins,
  available,
  onChange,
  onEnter,
  onRemove,
}: {
  line: DraftLine
  /** Available stock at the source site; undefined while unknown. */
  available: number | undefined
  showSourceBin: boolean
  sourceBins: SourceBin[]
  onChange: (patch: Partial<DraftLine>) => void
  /** Enter in the quantity field, e.g. to return to the part search. */
  onEnter?: () => void
  /** Set where a position can be taken out again. */
  onRemove?: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const issue = draftQtyIssue(line)
  const lineReason = issue ? t(`inventory:quantityField.${issue}`) : null
  const errorId = `transfer-qty-error-${line.catalogItemId}`

  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_120px]">
      <div>
        <p className="text-sm font-medium">{line.sku}</p>
        <p className="text-xs text-muted-foreground">{line.name}</p>
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 px-2"
            data-action-exempt="ui-state"
            aria-label={t('inventory:stockTransfers.edit.removeAria', { sku: line.sku })}
            onClick={onRemove}
          >
            {t('inventory:stockTransfers.edit.remove')}
          </Button>
        ) : null}
      </div>
      <div className="space-y-2">
        <Label htmlFor={transferQtyInputId(line.catalogItemId)} className={REQUIRED_LABEL_CLASS}>
          {t('inventory:stockTransfers.create.quantity')}
        </Label>
        <Input
          id={transferQtyInputId(line.catalogItemId)}
          value={line.requestedQty}
          onChange={(event) => onChange({ requestedQty: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !onEnter) return
            event.preventDefault()
            onEnter()
          }}
          aria-label={t('inventory:stockTransfers.create.requestedQtyAria', { sku: line.sku })}
          {...quantityInputProps({ text: line.requestedQty, reason: lineReason, reasonId: errorId })}
        />
        {lineReason && line.requestedQty.trim() !== '' ? (
          <p id={errorId} role="alert" data-testid={`qty-error-${line.sku}`} className="text-xs text-destructive">
            {lineReason}
          </p>
        ) : null}
        {parseGermanQuantity(line.requestedQty) > TRANSFER_MAX_QTY ? (
          <p role="alert" data-testid={`qty-max-${line.sku}`} className="text-xs text-destructive">
            {t('inventory:stockTransfers.create.qtyAboveMax', { max: transferMaxQtyLabel() })}
          </p>
        ) : null}
        {exceedsAvailable(line.requestedQty, available) ? (
          <p role="status" data-testid={`qty-warning-${line.sku}`} className="text-xs text-warning">
            {t('inventory:stockTransfers.create.qtyExceedsAvailable', { qty: available })}
          </p>
        ) : null}
        {showSourceBin ? (
          <Select value={line.sourceLocationId ?? undefined} onValueChange={(value) => onChange({ sourceLocationId: value })}>
            <SelectTrigger aria-label={t('inventory:stockTransfers.create.sourceBinAria', { sku: line.sku })}>
              <SelectValue placeholder={t('inventory:stockTransfers.create.sourceBinOptional')} />
            </SelectTrigger>
            <SelectContent>
              {sourceBins.map((location) => (
                <SelectItem key={location.id} value={location.id}>
                  {formatLocationLabel(location.code, location.name)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
    </div>
  )
}
