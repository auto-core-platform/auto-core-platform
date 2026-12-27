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
import { OnOrderParts } from '@/features/part-cancellations/OnOrderParts'
import { StagedPartsReturnSection } from './StagedPartsReturnSection'
import { hasUnchosenBin } from './staged-return-bins'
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

/** Why the confirm button is blocked; loading and load errors block so no customer notice is skipped unseen. */
function resolveDisabledReasonKey(isLoadingPreview: boolean, previewError: boolean, missingBin: boolean) {
  if (isLoadingPreview) return 'statusMenu.dialog.loadingReason' as const
  if (previewError) return 'statusMenu.dialog.loadErrorReason' as const
  if (missingBin) return 'statusMenu.dialog.missingBinReason' as const
  return null
}

const NOTHING_ON_ORDER: ComponentProps<typeof OnOrderParts> = { parts: [], wish: 'CANCEL', onWishChange: () => {} }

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
