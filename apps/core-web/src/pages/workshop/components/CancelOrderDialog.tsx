import { useId } from 'react'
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
import { useQuantityWithUnit } from '@/lib/inventory-unit'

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
  onClose: () => void
  onConfirm: () => void
}

function formatBinLabel(bin: { code: string; name: string }): string {
  return bin.name && bin.code && bin.name !== bin.code ? `${bin.name} (${bin.code})` : bin.name || bin.code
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
  onClose,
  onConfirm,
}: CancelOrderDialogProps) {
  const { t } = useTranslation('workshop')
  const formatQty = useQuantityWithUnit()
  const reasonId = useId()

  const hasMissingBin = stagedParts.some((part) => !selectedLocations[part.reservationId])
  const disabledReason =
    hasStagedParts && !isLoadingPreview && !previewError && hasMissingBin
      ? t('statusMenu.dialog.missingBinReason')
      : null
  const confirmDisabled = isCancelling || isLoadingPreview || previewError || Boolean(disabledReason)

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent className="w-[calc(100vw-2rem)] max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('statusMenu.dialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('statusMenu.dialog.body')}</AlertDialogDescription>
        </AlertDialogHeader>

        {hasStagedParts ? (
          <div className="space-y-3" data-testid="cancel-order-staged-parts">
            {isLoadingPreview ? (
              <p className="text-sm text-muted-foreground">{t('statusMenu.dialog.loadingParts')}</p>
            ) : previewError ? (
              <p className="text-sm text-destructive" role="alert">
                {t('statusMenu.dialog.previewError')}
              </p>
            ) : stagedParts.length > 0 ? (
              <div className="space-y-2.5">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t('statusMenu.dialog.returnHeading')}
                </p>
                <ul className="space-y-2.5">
                  {stagedParts.map((part) => {
                    const selectedId = selectedLocations[part.reservationId] ?? ''
                    const selectedBin =
                      bins.find((bin) => bin.id === selectedId) ??
                      (part.resolvedLocation?.id === selectedId ? part.resolvedLocation : undefined)
                    const partLabel = part.itemNo || part.description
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

                    const availableBins =
                      selectedBin && !bins.some((b) => b.id === selectedBin.id)
                        ? [selectedBin, ...bins]
                        : bins

                    return (
                      <li
                        key={part.reservationId}
                        className="rounded-md border bg-muted/30 p-3 space-y-2"
                        data-testid={`cancel-staged-part-${part.reservationId}`}
                      >
                        <div className="space-y-0.5">
                          <p className="text-sm font-medium leading-snug">{summaryText}</p>
                          {part.itemNo && part.description ? (
                            <p className="text-xs text-muted-foreground">{part.description}</p>
                          ) : null}
                          {part.resolutionSource === 'default' && selectedId === part.resolvedLocation?.id ? (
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
                  })}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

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
              {isCancelling ? t('statusMenu.dialog.cancelling') : t('statusMenu.dialog.confirm')}
            </AlertDialogAction>
            <DisabledReason id={reasonId} reason={disabledReason} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
