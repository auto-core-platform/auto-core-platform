import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import { useLoanerBookings, useReturnLoanerBooking, type LoanerBooking, type LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import type { LoanerReturnTarget } from './loaner-return-summary'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import type { LoanerDamageFollowUp } from './LoanerDamageFollowUpDialog'
import { toDamagePayload, type LoanerDamageDraft, type LoanerDamageZone } from './loaner-damage'
import type { LoanerTimeReason } from './loaner-actual-time'
import { parseLoanerKm } from './loaner-km'
import { loanerLimitIssues } from './loaner-limit-issues'
import { proposeLoanerFuel } from './loaner-charges'
import type { LoanerChargeDrafts } from './use-loaner-charge-drafts'
import type { LoanerReturnBilling } from './LoanerReturnBillingFields'
import { useCreateLoanerFeeInvoiceDraft } from './use-create-loaner-fee-invoice'
import { buildReturnNotice } from './loaner-return-notice'
import { buildReturnCostPayload, type LoanerReturnCostForm, canInvoiceSeparately } from './loaner-return-cost'

type Input = {
  booking: LoanerReturnTarget | null
  preview: LoanerReturnCostPreview | undefined
  costForm: LoanerReturnCostForm | null
  values: {
    odometer: string
    fuel: string
    damageNotes: string
    billing: LoanerReturnBilling
    time: { iso: string | undefined; timeReason: LoanerTimeReason | undefined }
    jump: { confirmed: boolean; reject: (message: string) => void }
    charges: LoanerChargeDrafts
  }
  /** The damages to save, or null when the form is not complete. */
  validate: () => LoanerDamageDraft[] | null
  /** The server rejected the reading: shown at the odometer field instead of a toast. */
  onOdometerRejected: (message: string) => void
  /** The server rejected the amount (above its limit): shown at the amount field instead of a toast. */
  onAmountRejected: (message: string) => void
  onClose: () => void
  /** New damage was recorded: the caller offers follow-up actions instead of closing. */
  onDamageRecorded: (followUp: LoanerDamageFollowUp) => void
}

function buildReturnPayload(
  values: Input['values'],
  drafts: LoanerDamageDraft[],
  preview: LoanerReturnCostPreview | undefined,
  costForm: LoanerReturnCostForm | null,
) {
  const cost = preview && costForm ? buildReturnCostPayload(costForm, preview) : {}
  const charges = values.charges.inputs(preview ? proposeLoanerFuel(preview, values.fuel).state === 'ok' : false)
  return {
    ...(charges.length ? { charges } : {}),
    returnedAt: values.time.iso,
    timeReason: values.time.timeReason,
    odometerIn: parseLoanerKm(values.odometer) as number,
    confirmOdometerJump: values.jump.confirmed || undefined,
    fuelIn: Number(values.fuel),
    damageNotesIn: values.damageNotes.trim() || undefined,
    newDamages: toDamagePayload(drafts),
    workshopOrderId: values.billing.orderId || undefined,
    ...cost,
  }
}

type ReturnResult = Parameters<typeof buildReturnNotice>[0] & { feeOutcome?: string }

function buildFollowUp(
  result: { id: string; loanerVehicleId: string; customerId?: string; newDamageCount?: number },
  values: Input['values'],
  drafts: LoanerDamageDraft[],
  zoneLabel: (zone: LoanerDamageZone) => string,
): LoanerDamageFollowUp {
  return {
    vehicleId: result.loanerVehicleId,
    bookingId: result.id,
    count: result.newDamageCount ?? 0,
    customerId: result.customerId ?? '',
    reportedIssue: drafts.map((draft) => `${zoneLabel(draft.zone)}: ${draft.note}`).join('\n'),
    odometer: parseLoanerKm(values.odometer) as number,
    fuelLevel: Number(values.fuel),
  }
}

function showReturnSavedToast(
  result: ReturnResult | undefined,
  bookings: LoanerBooking[],
  t: TFunction<'workshop'>,
) {
  const description = result ? buildReturnNotice(result, bookings, t) : undefined
  if (result?.feeOutcome === 'ORDER_INVOICED') {
    toast.warning(t('loaner.toast.returnOrderInvoiced'), { description })
  } else {
    toast.success(t('loaner.toast.returnSuccess'), { description })
  }
}

/** Creates the own invoice when it was asked for and the cost reached no order. */
async function invoiceIfAsked(
  billing: LoanerReturnBilling,
  costForm: LoanerReturnCostForm | null,
  result: { id: string; feeOutcome?: string } | undefined,
  createDraft: (bookingId: string) => Promise<void>,
) {
  if (!billing.ownInvoice || !canInvoiceSeparately(costForm, billing.orderId) || !result) return
  if (result.feeOutcome === 'NO_ORDER' || result.feeOutcome === 'ORDER_INVOICED') await createDraft(result.id)
}

/** Submit handler of the return dialog: validates, saves and reports the outcome. */
export function useLoanerReturnSubmit({ booking, preview, costForm, values, validate, onOdometerRejected, onAmountRejected, onClose, onDamageRecorded }: Input) {
  const { t } = useTranslation('workshop')
  const returnLoaner = useReturnLoanerBooking()
  const { createDraft } = useCreateLoanerFeeInvoiceDraft()
  const { data: bookingsData } = useLoanerBookings(undefined, { enabled: booking !== null })

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const drafts = validate()
    if (!booking || !drafts) return
    try {
      const result = await returnLoaner.mutateAsync({
        id: booking.id,
        data: buildReturnPayload(values, drafts, preview, costForm),
      })
      showReturnSavedToast(result, bookingsData?.data ?? [], t)
      await invoiceIfAsked(values.billing, costForm, result, createDraft)
      if (result?.newDamageCount) onDamageRecorded(buildFollowUp(result, values, drafts, (zone) => t(`loaner.damage.zone.${zone}`)))
      else onClose()
    } catch (error) {
      showRejection(error)
    }
  }

  /** A rejection of a field shows at that field, everything else as a toast. */
  function showRejection(error: unknown) {
    const limits = loanerLimitIssues(error)
    const message = getErrorMessage(error, t('loaner.toast.returnFailed'))
    const code = getErrorCode(error)
    if (code === 'LOANER_ODOMETER_IN_CONFIRM_REQUIRED') values.jump.reject(message)
    else if (limits.odometerIn || code === 'LOANER_ODOMETER_IN_INVALID') onOdometerRejected(message)
    else if (limits.feeCents) onAmountRejected(message)
    else toast.error(message)
  }

  return { handleSubmit, isPending: returnLoaner.isPending }
}
