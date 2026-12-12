import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatNumber } from '@/lib/format'
import { exceedsAvailable } from './stock-transfer-availability'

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
  sourceLocationId?: string
}

type Site = { id: string; name: string; code: string }
type SourceBin = { id: string; code: string; name: string }
type PartResult = { id: string; sku: string; name: string }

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

/** Request lines for the API; throws with a message when a quantity is not a positive number. */
export function toTransferPayloadLines(lines: DraftLine[], showSourceBin: boolean, t: TFunction<['inventory', 'common']>) {
  return lines.map((line) => {
    const requestedQty = Number(line.requestedQty)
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
      <Label htmlFor={id}>{label}</Label>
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
  onPick,
}: {
  isSearching: boolean
  results: PartResult[]
  sourceAvailable: AvailabilityMap
  destAvailable: AvailabilityMap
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

  return results.map((item) => (
    <button
      key={item.id}
      type="button"
      className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 px-3 py-2 text-left text-sm hover:bg-muted/50"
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
  ))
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

  return (
    <div className="mt-4 space-y-2">
      <Label htmlFor="transfer-part-search">{t('inventory:stockTransfers.create.addParts')}</Label>
      <Input
        id="transfer-part-search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder={t('inventory:stockTransfers.create.searchPartsPlaceholder')}
      />
      {query.trim().length > 0 ? (
        <div className="max-h-40 overflow-y-auto rounded-md border border-border">
          <PartResults
            isSearching={isSearching}
            results={results}
            sourceAvailable={sourceAvailable}
            destAvailable={destAvailable}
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
}: {
  line: DraftLine
  /** Available stock at the source site; undefined while unknown. */
  available: number | undefined
  showSourceBin: boolean
  sourceBins: SourceBin[]
  onChange: (patch: Partial<DraftLine>) => void
}) {
  const { t } = useTranslation(['inventory', 'common'])

  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_120px]">
      <div>
        <p className="text-sm font-medium">{line.sku}</p>
        <p className="text-xs text-muted-foreground">{line.name}</p>
      </div>
      <div className="space-y-2">
        <Input
          type="number"
          min="0.001"
          max={TRANSFER_MAX_QTY}
          step="0.001"
          value={line.requestedQty}
          onChange={(event) => onChange({ requestedQty: event.target.value })}
          aria-label={t('inventory:stockTransfers.create.requestedQtyAria', { sku: line.sku })}
        />
        {Number(line.requestedQty) > TRANSFER_MAX_QTY ? (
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
                  {t('inventory:shared.locationCodeName', { code: location.code, name: location.name })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
    </div>
  )
}
