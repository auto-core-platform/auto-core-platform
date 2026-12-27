import { useTranslation } from 'react-i18next'
import type { StorageLocation } from '@/api/locations'
import type { CancelWorkshopOrderPreviewItem } from '@/api/workshop'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useQuantityWithUnit } from '@/lib/inventory-unit'

function formatBinLabel(bin: { code: string; name: string }): string {
  return bin.name && bin.code && bin.name !== bin.code ? `${bin.name} (${bin.code})` : bin.name || bin.code
}

interface StagedPartReturnRowProps {
  part: CancelWorkshopOrderPreviewItem
  bins: StorageLocation[]
  selectedId: string
  isCancelling: boolean
  onReturnLocationChange?: (reservationId: string, locationId: string) => void
}

function resolveStagedPartDisplay(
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

function StagedPartReturnRow({
  part,
  bins,
  selectedId,
  isCancelling,
  onReturnLocationChange,
}: StagedPartReturnRowProps) {
  const { t } = useTranslation('workshop')
  const formatQty = useQuantityWithUnit()
  const { selectedBin, availableBins, partLabel, showDefaultHint } = resolveStagedPartDisplay(
    part,
    bins,
    selectedId,
  )
  const qtyWithUnit = formatQty(part.quantity, part.unit)
  const summaryText = selectedBin
    ? t('statusMenu.dialog.returnLine', {
        quantity: qtyWithUnit,
        part: partLabel,
        location: selectedBin.name || selectedBin.code,
      })
    : t('statusMenu.dialog.returnLineMissing', {
        quantity: qtyWithUnit,
        part: partLabel,
      })

  return (
    <li className="rounded-md border bg-muted/30 p-3 space-y-2" data-testid={`cancel-staged-part-${part.reservationId}`}>
      <div className="space-y-0.5">
        <p className="text-sm font-medium leading-snug">{summaryText}</p>
        {part.itemNo && part.description ? <p className="text-xs text-muted-foreground">{part.description}</p> : null}
        {showDefaultHint ? (
          <p className="text-xs text-muted-foreground">{t('statusMenu.dialog.defaultBinHint')}</p>
        ) : null}
      </div>

      <Select
        value={selectedId}
        onValueChange={(value) => onReturnLocationChange?.(part.reservationId, value)}
        disabled={isCancelling}
      >
        <SelectTrigger
          className="min-h-11 w-full"
          aria-label={`${t('statusMenu.dialog.returnLocationLabel')}: ${partLabel}`}
          data-testid={`cancel-return-bin-${part.reservationId}`}
        >
          <SelectValue placeholder={t('statusMenu.dialog.returnLocationPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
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
            <StagedPartReturnRow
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
