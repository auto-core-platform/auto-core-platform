import { useId, type ComponentProps } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StorageLocation } from '@/api/locations'
import type { CancelWorkshopOrderPreviewItem, CancelWorkshopOrderPreviewResponse } from '@/api/workshop'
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
import { IssuedPartsReturnSection, type IssuedPartsReturn } from './IssuedPartsReturnSection'
import { StagedPartsReturnSection } from './StagedPartsReturnSection'
import { hasUnchosenBin } from './staged-return-bins'
import { CancelOrderCustomerNotice, type CancelCustomerNotice } from './CancelOrderCustomerNotice'
import { CancelOrderLosses } from './CancelOrderLosses'
import { CancelOrderReason, type CancelReasonChoice } from './CancelOrderReason'

interface CancelOrderDialogProps {
  open: boolean
  isCancelling: boolean
  hasStagedParts?: boolean
  stagedParts?: CancelWorkshopOrderPreviewItem[]
  bins?: StorageLocation[]
  selectedLocations?: Record<string, string>
  onReturnLocationChange?: (reservationId: string, locationId: string) => void
  /** AUT-4826: parts already issued; each needs a bin, or the choice that it stays issued, before the order can be cancelled. */
  issued?: IssuedPartsReturn
  isLoadingPreview?: boolean
  previewError?: boolean
  customerNotice?: CancelCustomerNotice | null
  onOrder?: ComponentProps<typeof OnOrderParts>
  reason: CancelReasonChoice
  losses?: CancelWorkshopOrderPreviewResponse
  /** AUT-3915: set for an accepted appointment that could simply go back to the planner. */
  keepAppointment?: { checked: boolean; onChange: (checked: boolean) => void } | null
  onClose: () => void
  onConfirm: () => void
}

/** Why the confirm button is blocked; loading and load errors block so no customer notice is skipped unseen. */
function resolveDisabledReasonKey({ issued, ...state }: ConfirmState) {
  if (state.isLoadingPreview) return 'statusMenu.dialog.loadingReason' as const
  if (state.previewError) return 'statusMenu.dialog.loadErrorReason' as const
  if (issued.parts.some((part) => part.issueSource === 'MISSING')) return 'statusMenu.dialog.issuedNotReturnable' as const
  if (state.missingReason) return 'cancelUndo.reasonMissing' as const
  const missingBin =
    hasUnchosenBin(state.hasStagedParts, state.stagedParts, state.selectedLocations) ||
    hasUnchosenBin(true, issued.parts, issued.selectedLocations)
  if (missingBin) return 'statusMenu.dialog.missingBinReason' as const
  return null
}

const NOTHING_ON_ORDER: ComponentProps<typeof OnOrderParts> = { parts: [], wish: 'CANCEL', onWishChange: () => {} }
const NOTHING_ISSUED: IssuedPartsReturn = { parts: [], selectedLocations: {} }

function KeepAppointmentChoice({ choice, disabled }: { choice: CancelOrderDialogProps['keepAppointment']; disabled: boolean }) {
  const { t } = useTranslation('workshop')
  const name = useId()
  if (!choice) return null
  const option = (value: boolean, label: string) => (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <input type="radio" name={name} className="size-4" checked={choice.checked === value} disabled={disabled} onChange={() => choice.onChange(value)} />
      {label}
    </label>
  )
  return (
    <fieldset data-testid="cancel-keep-appointment">
      <legend className="text-sm font-medium">{t('intakeUndo.keepQuestion')}</legend>
      {option(true, t('intakeUndo.keepYes'))}
      {option(false, t('intakeUndo.keepNo'))}
    </fieldset>
  )
}

type CancelConsequencesProps = Pick<
  CancelOrderDialogProps,
  'hasStagedParts' | 'isLoadingPreview' | 'previewError' | 'stagedParts' | 'bins' | 'selectedLocations' | 'isCancelling' | 'onReturnLocationChange' | 'issued' | 'customerNotice' | 'onOrder'
>

/** What a real cancellation touches: staged and issued parts, parts on order and the customer notice. */
function CancelConsequences({ customerNotice = null, onOrder = NOTHING_ON_ORDER, issued = NOTHING_ISSUED, isCancelling, ...parts }: CancelConsequencesProps) {
  const { hasStagedParts = false, isLoadingPreview = false, previewError = false, stagedParts = [], bins = [], selectedLocations = {} } = parts
  return (
    <>
      <StagedPartsReturnSection
        hasStagedParts={hasStagedParts}
        isLoadingPreview={isLoadingPreview}
        previewError={previewError}
        stagedParts={stagedParts}
        bins={bins}
        selectedLocations={selectedLocations}
        isCancelling={isCancelling}
        onReturnLocationChange={parts.onReturnLocationChange}
      />
      <IssuedPartsReturnSection issued={issued} bins={bins} isCancelling={isCancelling} />
      <OnOrderParts {...onOrder} />
      <CancelOrderCustomerNotice notice={customerNotice} disabled={isCancelling} />
    </>
  )
}

type CancelDetailsProps = CancelConsequencesProps & Pick<CancelOrderDialogProps, 'reason' | 'losses'> & { hidden: boolean }

/** Why, what goes away and what it touches; nothing of it applies when the appointment is kept. */
function CancelDetails({ hidden, reason, losses, ...consequences }: CancelDetailsProps) {
  if (hidden) return null
  return (
    <>
      <CancelOrderReason choice={reason} disabled={consequences.isCancelling} />
      <CancelOrderLosses losses={losses} />
      <CancelConsequences {...consequences} />
    </>
  )
}

type ConfirmState = {
  keeping: boolean
  isCancelling: boolean
  isLoadingPreview: boolean
  previewError: boolean
  hasStagedParts: boolean
  stagedParts: Parameters<typeof hasUnchosenBin>[1]
  selectedLocations: Parameters<typeof hasUnchosenBin>[2]
  issued: IssuedPartsReturn
  missingReason: boolean
}

/** Label of the confirm button and why it is blocked. */
function resolveConfirmState(t: TFunction<'workshop'>, state: ConfirmState) {
  // Keeping the appointment cancels nothing, so parts and the customer notice do not apply.
  const key = state.keeping ? null : resolveDisabledReasonKey(state)
  const idleLabel = state.keeping ? t('intakeUndo.action') : t('statusMenu.dialog.confirm')
  const disabledReason = key ? t(key) : null
  return {
    disabledReason,
    confirmDisabled: state.isCancelling || Boolean(disabledReason),
    confirmLabel: state.isCancelling ? t('statusMenu.dialog.cancelling') : idleLabel,
  }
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
  issued = NOTHING_ISSUED,
  isLoadingPreview = false,
  previewError = false,
  customerNotice = null,
  onOrder = NOTHING_ON_ORDER,
  keepAppointment = null,
  reason,
  losses,
  onClose,
  onConfirm,
}: CancelOrderDialogProps) {
  const { t } = useTranslation('workshop')
  const reasonId = useId()

  const keeping = keepAppointment?.checked === true
  const { disabledReason, confirmDisabled, confirmLabel } = resolveConfirmState(t, {
    keeping,
    isCancelling,
    hasStagedParts,
    isLoadingPreview,
    previewError,
    stagedParts,
    selectedLocations,
    issued,
    missingReason: reason.reason === null,
  })

  const handleOpenChange = (next: boolean) => {
    if (!next) onClose()
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent className="max-h-[calc(100svh-2rem)] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('statusMenu.dialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t(keeping ? 'intakeUndo.keepBody' : 'statusMenu.dialog.body')}</AlertDialogDescription>
        </AlertDialogHeader>

        <KeepAppointmentChoice choice={keepAppointment} disabled={isCancelling} />

        <CancelDetails
          hidden={keeping}
          reason={reason}
          losses={losses}
          hasStagedParts={hasStagedParts}
          isLoadingPreview={isLoadingPreview}
          previewError={previewError}
          stagedParts={stagedParts}
          bins={bins}
          selectedLocations={selectedLocations}
          isCancelling={isCancelling}
          onReturnLocationChange={onReturnLocationChange}
          issued={issued}
          customerNotice={customerNotice}
          onOrder={onOrder}
        />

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
