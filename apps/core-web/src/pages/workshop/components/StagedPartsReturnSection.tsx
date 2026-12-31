import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StorageLocation } from '@/api/locations'
import type { CancelWorkshopOrderPreviewItem } from '@/api/workshop'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { STAYS_ISSUED } from './staged-return-bins'

function formatBinLabel(bin: { code: string; name: string }): string {
  return bin.name && bin.code && bin.name !== bin.code ? `${bin.name} (${bin.code})` : bin.name || bin.code
}

interface PartReturnRowProps {
  part: CancelWorkshopOrderPreviewItem
  bins: StorageLocation[]
  selectedId: string
  isCancelling: boolean
  onReturnLocationChange?: (reservationId: string, locationId: string) => void
  /** A line can be staged and issued at once: ids and the name of the select keep the two rows apart. */
  rowTestId?: string
  selectTestId?: string
  selectLabel?: string
  /** Issued before the cutover: offers "does not come back" beside the bins (AUT-4826). */
  mayStayIssued?: boolean
}

function resolvePartDisplay(
  part: CancelWorkshopOrderPreviewItem,
  bins: StorageLocation[],
  selectedId: string,
) {
  const selectedBin =
    bins.find((bin) => bin.id === selectedId) ??
    (part.resolvedLocation?.id === selectedId ? part.resolvedLocation : undefined)
  const availableBins =
    selectedBin && !bins.some((b) => b.id === selectedBin.id) ? [selectedBin, ...bins] : bins
  return {
    selectedBin,
    availableBins,
    partLabel: part.itemNo || part.description,
    showDefaultHint: part.resolutionSource === 'default' && selectedId === part.resolvedLocation?.id,
  }
}

function partReturnSummary(
  t: TFunction<'workshop'>,
  values: { quantity: string; part: string },
  selectedId: string,
  bin: { code: string; name: string } | undefined,
): string {
  if (selectedId === STAYS_ISSUED) return t('statusMenu.dialog.staysIssuedLine', values)
  if (!bin) return t('statusMenu.dialog.returnLineMissing', values)
  return t('statusMenu.dialog.returnLine', { ...values, location: bin.name || bin.code })
}

/** One part and the bin it goes back to, for staged and issued parts. */
export function PartReturnRow({
  part,
  bins,
  selectedId,
  isCancelling,
  onReturnLocationChange,
  rowTestId = 'cancel-staged-part',
  selectTestId = 'cancel-return-bin',
  selectLabel,
  mayStayIssued = false,
}: PartReturnRowProps) {
  const { t } = useTranslation('workshop')
  const formatQty = useQuantityWithUnit()
  const { selectedBin, availableBins, partLabel, showDefaultHint } = resolvePartDisplay(
    part,
    bins,
    selectedId,
  )
  const quantity = formatQty(part.quantity, part.unit)
  const summaryText = partReturnSummary(t, { quantity, part: partLabel }, selectedId, selectedBin)

  return (
    <li className="rounded-md border bg-muted/30 p-3 space-y-2" data-testid={`${rowTestId}-${part.reservationId}`}>
      <div className="space-y-0.5">
        <p className="text-sm font-medium leading-snug">{summaryText}</p>
        {part.itemNo && part.description ? <p className="text-xs text-muted-foreground">{part.description}</p> : null}
        {showDefaultHint ? (
          <p className="text-xs text-muted-foreground">{t('statusMenu.dialog.defaultBinHint')}</p>
        ) : null}
        {mayStayIssued ? <p className="text-xs text-muted-foreground">{t('statusMenu.dialog.beforeCutoverHint')}</p> : null}
      </div>

      <Select
        value={selectedId}
        onValueChange={(value) => onReturnLocationChange?.(part.reservationId, value)}
        disabled={isCancelling}
      >
        <SelectTrigger
          className="min-h-11 w-full"
          aria-label={`${selectLabel ?? t('statusMenu.dialog.returnLocationLabel')}: ${partLabel}`}
          data-testid={`${selectTestId}-${part.reservationId}`}
        >
          <SelectValue placeholder={t('statusMenu.dialog.returnLocationPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {mayStayIssued ? <SelectItem value={STAYS_ISSUED}>{t('statusMenu.dialog.staysIssuedOption')}</SelectItem> : null}
          {availableBins.map((bin) => (
            <SelectItem key={bin.id} value={bin.id}>
              {formatBinLabel(bin)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </li>
  )
}

export interface StagedPartsReturnSectionProps {
  hasStagedParts: boolean
  isLoadingPreview: boolean
  previewError: boolean
  stagedParts: CancelWorkshopOrderPreviewItem[]
  bins: StorageLocation[]
  selectedLocations: Record<string, string>
  isCancelling: boolean
  onReturnLocationChange?: (reservationId: string, locationId: string) => void
}

export function StagedPartsReturnSection({
  hasStagedParts,
  isLoadingPreview,
  previewError,
  stagedParts,
  bins,
  selectedLocations,
  isCancelling,
  onReturnLocationChange,
}: StagedPartsReturnSectionProps) {
  const { t } = useTranslation('workshop')

  if (!hasStagedParts) return null
  if (isLoadingPreview) {
    return (
      <div className="space-y-3" data-testid="cancel-order-staged-parts">
        <p className="text-sm text-muted-foreground">{t('statusMenu.dialog.loadingParts')}</p>
      </div>
    )
  }
  if (previewError) {
    return (
      <div className="space-y-3" data-testid="cancel-order-staged-parts">
        <p className="text-sm text-destructive" role="alert">
          {t('statusMenu.dialog.previewError')}
        </p>
      </div>
    )
  }
  if (stagedParts.length === 0) return null

  return (
    <div className="space-y-3" data-testid="cancel-order-staged-parts">
      <div className="space-y-2.5">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t('statusMenu.dialog.returnHeading')}
        </p>
        <ul className="space-y-2.5">
          {stagedParts.map((part) => (
            <PartReturnRow
              key={part.reservationId}
              part={part}
              bins={bins}
              selectedId={selectedLocations[part.reservationId] ?? ''}
              isCancelling={isCancelling}
              onReturnLocationChange={onReturnLocationChange}
            />
          ))}
        </ul>
      </div>
    </div>
  )
}
