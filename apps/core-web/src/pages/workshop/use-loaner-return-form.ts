import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import { hasLoanerProtocolErrors, validateLoanerProtocol, type LoanerProtocolErrors } from './loaner-protocol-validation'
import { checkLoanerReturnCost, initialReturnCostForm, type LoanerReturnCostForm } from './loaner-return-cost'
import type { LoanerDamageDraft } from './loaner-damage'
import type { LoanerReturnBilling } from './LoanerReturnBillingFields'
import { computeLoanerReturnDiff, type LoanerReturnTarget } from './loaner-return-summary'
import { findLoanerReturnJump } from './loaner-return-jump'
import { useLoanerReturnJump } from './use-loaner-return-jump'

/** Form state, live hand-over diff and validation of the return dialog. */
export function useLoanerReturnForm(booking: LoanerReturnTarget | null, preview: LoanerReturnCostPreview | undefined) {
  const { t } = useTranslation('workshop')
  const [odometer, setOdometerValue] = useState('')
  const [fuel, setFuelValue] = useState(booking?.fuelOut != null ? String(booking.fuelOut) : '')
  const [damageNotes, setDamageNotes] = useState('')
  const [damageDrafts, setDamageDrafts] = useState<LoanerDamageDraft[]>([])
  const [errors, setErrors] = useState<LoanerProtocolErrors>({})
  const [serverOdometerError, setServerOdometerError] = useState<string | null>(null)
  const [serverAmountError, setServerAmountError] = useState<string | null>(null)
  const [costForm, setCostFormValue] = useState<LoanerReturnCostForm | null>(null)
  const [billing, setBilling] = useState<LoanerReturnBilling>({ orderId: '', ownInvoice: false })

  const jump = useLoanerReturnJump(odometer, findLoanerReturnJump(odometer, booking?.odometerOut, preview?.actualDays))

  function setOdometer(value: string) {
    setErrors((prev) => ({ ...prev, odometer: undefined }))
    setServerOdometerError(null)
    setOdometerValue(value)
  }

  function setFuel(value: string) {
    setErrors((prev) => ({ ...prev, fuel: undefined }))
    setFuelValue(value)
  }

  function setCostForm(value: LoanerReturnCostForm | null) {
    setServerAmountError(null)
    setCostFormValue(value)
  }

  useEffect(() => {
    setCostFormValue(preview ? initialReturnCostForm(preview) : null)
  }, [preview])

  const diff = computeLoanerReturnDiff({
    odometerOut: booking?.odometerOut ?? null,
    fuelOut: booking?.fuelOut ?? null,
    damageNotesOut: booking?.damageNotesOut ?? null,
    odometer,
    fuel,
    damageNotes,
  })

  function validate() {
    setServerOdometerError(null)
    setServerAmountError(null)
    const fieldErrors = validateLoanerProtocol({ odometer, fuel, minOdometer: booking?.odometerOut })
    setErrors(fieldErrors)
    if (hasLoanerProtocolErrors(fieldErrors)) return false
    if (!jump.validate()) return false
    const check = preview && costForm ? checkLoanerReturnCost(costForm, preview) : 'ok'
    if (check !== 'ok') {
      // A malformed amount is flagged inline at the field; an empty one is not, so it keeps the toast.
      if (check !== 'amountInvalid' || costForm?.amount.trim() === '') toast.error(t(`loaner.toast.cost.${check}`))
      return false
    }
    return true
  }

  return { odometer, setOdometer, fuel, setFuel, damageNotes, setDamageNotes, damageDrafts, setDamageDrafts, errors, serverOdometerError, setServerOdometerError, serverAmountError, setServerAmountError, costForm, setCostForm, diff, validate, jump, billing, setBilling }
}
