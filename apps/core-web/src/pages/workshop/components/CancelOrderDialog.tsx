import { useId, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { StorageLocation } from '@/api/locations'
import type { CancelWorkshopOrderPreviewItem } from '@/api/workshop'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { OnOrderParts } from '@/features/part-cancellations/OnOrderParts'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { CancelOrderCustomerNotice, type CancelCustomerNotice } from './CancelOrderCustomerNotice'

interface CancelOrderDialogProps {
  open: boolean
  isCancelling: boolean
  hasStagedParts?: boolean
  stagedParts?: CancelWorkshopOrderPreviewItem[]
  bins?: StorageLocation[]
  selectedLocations?: Record<string, string>
  onReturnLocationChange?: (reservationId: string, locationId: string) => void
  isLoadingPreview?: boolean
  previewError?: boolean
  customerNotice?: CancelCustomerNotice | null
  onOrder?: ComponentProps<typeof OnOrderParts>
  onClose: () => void
  onConfirm: () => void
}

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

interface StagedPartsReturnSectionProps {
  hasStagedParts: boolean
  isLoadingPreview: boolean
  previewError: boolean
  stagedParts: CancelWorkshopOrderPreviewItem[]
  bins: StorageLocation[]
  selectedLocations: Record<string, string>
  isCancelling: boolean
  onReturnLocationChange?: (reservationId: string, locationId: string) => void
}

function StagedPartsReturnSection({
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

/** Why the confirm button is blocked; loading and load errors block so no customer notice is skipped unseen. */
function resolveDisabledReasonKey(isLoadingPreview: boolean, previewError: boolean, missingBin: boolean) {
  if (isLoadingPreview) return 'statusMenu.dialog.loadingReason' as const
  if (previewError) return 'statusMenu.dialog.loadErrorReason' as const
  if (missingBin) return 'statusMenu.dialog.missingBinReason' as const
  return null
}

const NOTHING_ON_ORDER: ComponentProps<typeof OnOrderParts> = { parts: [], wish: 'CANCEL', onWishChange: () => {} }

/** A staged part whose return bin is still to be chosen, once the preview is there. */
function hasUnchosenBin(
  previewShown: boolean,
  stagedParts: CancelWorkshopOrderPreviewItem[],
  selectedLocations: Record<string, string>,
) {
  return previewShown && stagedParts.some((part) => !selectedLocations[part.reservationId])
}

/** Confirmation before an order is cancelled (AUT-2499, AUT-3124); the server re-checks every rule. */
export function CancelOrderDialog({
  open,
  isCancelling,
  hasStagedParts = false,
  stagedParts = [],
  bins = [],
  selectedLocations = {},
  onReturnLocationChange,
  isLoadingPreview = false,
  previewError = false,
  customerNotice = null,
  onOrder = NOTHING_ON_ORDER,
  onClose,
  onConfirm,
}: CancelOrderDialogProps) {
  const { t } = useTranslation('workshop')
  const reasonId = useId()

  const previewReady = hasStagedParts && !isLoadingPreview && !previewError
  const missingBin = hasUnchosenBin(previewReady, stagedParts, selectedLocations)
  const disabledReasonKey = resolveDisabledReasonKey(isLoadingPreview, previewError, missingBin)
  const disabledReason = disabledReasonKey ? t(disabledReasonKey) : null
  const confirmDisabled = isCancelling || Boolean(disabledReason)
  const confirmLabel = isCancelling
    ? t('statusMenu.dialog.cancelling')
    : t('statusMenu.dialog.confirm')

  const handleOpenChange = (next: boolean) => {
    if (!next) onClose()
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('statusMenu.dialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('statusMenu.dialog.body')}</AlertDialogDescription>
        </AlertDialogHeader>

        <StagedPartsReturnSection
          hasStagedParts={hasStagedParts}
          isLoadingPreview={isLoadingPreview}
          previewError={previewError}
          stagedParts={stagedParts}
          bins={bins}
          selectedLocations={selectedLocations}
          isCancelling={isCancelling}
          onReturnLocationChange={onReturnLocationChange}
        />

        <OnOrderParts {...onOrder} />

        <CancelOrderCustomerNotice notice={customerNotice} disabled={isCancelling} />

        <AlertDialogFooter className="flex-col items-stretch gap-2 sm:flex-row sm:items-start sm:justify-end">
          <AlertDialogCancel className="min-h-11" disabled={isCancelling}>
            {t('statusMenu.dialog.keep')}
          </AlertDialogCancel>
          <div className="flex flex-col items-stretch sm:items-end gap-1">
            <AlertDialogAction
              className={`${buttonVariants({ variant: 'destructive' })} min-h-11`}
              disabled={confirmDisabled}
              aria-describedby={disabledReasonDescribedBy(reasonId, disabledReason)}
              onClick={(event) => {
                event.preventDefault()
                onConfirm()
              }}
            >
              {confirmLabel}
            </AlertDialogAction>
            <DisabledReason id={reasonId} reason={disabledReason} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
