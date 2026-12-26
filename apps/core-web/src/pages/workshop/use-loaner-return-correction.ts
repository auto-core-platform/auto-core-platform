import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCorrectLoanerReturn, type LoanerBooking } from '@/api/loaner-vehicles'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { formatLoanerKm, parseLoanerKm } from './loaner-km'
import type { LoanerFeeCorrection } from './LoanerFeeCorrectionNotice'
import { useLoanerCorrectionTimes } from './use-loaner-correction-times'
import { toDamagePayload } from './loaner-damage'
import { useLoanerDamageCapture } from './use-loaner-damage-capture'
import { hasLoanerProtocolErrors, validateLoanerProtocol, type LoanerProtocolErrors } from './loaner-protocol-validation'
import { findLoanerReturnJump, loanerLoanDays } from './loaner-return-jump'
import { useLoanerReturnJump } from './use-loaner-return-jump'

const ODOMETER_REJECTIONS = ['LOANER_ODOMETER_IN_INVALID', 'LOANER_CORRECTION_ABOVE_NEXT_HANDOVER', 'LOANER_ODOMETER_TOO_LARGE']

/** Only an edited damage text is sent, so an older long one never blocks the correction of other values. */
function changedDamageNotes(booking: LoanerBooking, value: string) {
  return value.trim() === (booking.damageNotesIn ?? '').trim() ? undefined : value.trim()
}

const text = (value: number | null | undefined) => (value == null ? '' : String(value))

/** A changed reading that is implausible for the loan duration needs the confirmation again. */
function correctionJump(booking: LoanerBooking, odometer: string) {
  if (parseLoanerKm(odometer) === booking.odometerIn || !booking.returnedAt) return null
  const days = loanerLoanDays(booking.handedOverAt ?? booking.plannedFrom, booking.returnedAt)
  return findLoanerReturnJump(odometer, booking.odometerOut, days)
}

/** Form state and submit of the correction of the last return, prefilled with the stored values. */
export function useLoanerReturnCorrection(booking: LoanerBooking, onClose: () => void) {
  const { t } = useTranslation('workshop')
  const correct = useCorrectLoanerReturn()
  const [odometer, setOdometerValue] = useState(formatLoanerKm(text(booking.odometerIn)))
  const [fuel, setFuel] = useState(text(booking.fuelIn))
  const [damageNotes, setDamageNotes] = useState(booking.damageNotesIn ?? '')
  const damage = useLoanerDamageCapture()
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<LoanerProtocolErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const jump = useLoanerReturnJump(odometer, correctionJump(booking, odometer))
  const { handedOver, returned } = useLoanerCorrectionTimes(booking)
  const [keptFee, setKeptFee] = useState<LoanerFeeCorrection | null>(null)

  function setOdometer(value: string) {
    setServerError(null)
    setOdometerValue(value)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const fieldErrors = validateLoanerProtocol({ odometer, fuel, minOdometer: booking.odometerOut })
    setErrors(fieldErrors)
    const timesOk = ![handedOver.issue, returned.issue].some(Boolean)
    const fieldsOk = [!hasLoanerProtocolErrors(fieldErrors), jump.validate(), timesOk].every(Boolean)
    const damageDrafts = damage.collect({ focus: fieldsOk })
    if (!fieldsOk || !damageDrafts) return
    try {
      const result = await correct.mutateAsync({
        id: booking.id,
        data: {
          handedOverAt: handedOver.iso,
          returnedAt: returned.iso,
          odometerIn: parseLoanerKm(odometer) as number,
          fuelIn: Number(fuel),
          damageNotesIn: changedDamageNotes(booking, damageNotes),
          newDamages: toDamagePayload(damageDrafts),
          reason: reason.trim(),
          confirmOdometerJump: jump.confirmed || undefined,
        },
      })
      reportSaved(result?.feeCorrection)
    } catch (error) {
      reportRejected(error)
    }
  }

  /** A billed or typed amount stays: its difference is shown until the user closes it. */
  function reportSaved(fee: LoanerFeeCorrection | undefined) {
    const updated = fee?.outcome === 'UPDATED' ? fee : undefined
    toast.success(t('loaner.correction.success'), {
      description: updated && t('loaner.correction.fee.updated', { amount: formatCurrency((updated.newCents ?? 0) / 100) }),
    })
    if (fee && !updated) setKeptFee(fee)
    else onClose()
  }

  function reportRejected(error: unknown) {
    const message = getErrorMessage(error, t('loaner.correction.failed'))
    const code = getErrorCode(error) ?? ''
    if (code === 'LOANER_ODOMETER_IN_CONFIRM_REQUIRED') jump.reject(message)
    else if (ODOMETER_REJECTIONS.includes(code)) setServerError(message)
    else toast.error(message)
  }

  return {
    odometer, setOdometer, fuel, setFuel, damageNotes, setDamageNotes, damage,
    handedOver, returned, keptFee,
    reason, setReason, errors, serverError, jump, handleSubmit, isPending: correct.isPending,
  }
}
