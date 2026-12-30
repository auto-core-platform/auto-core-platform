import { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import { hasLoanerProtocolErrors, validateLoanerProtocol, type LoanerProtocolErrors } from './loaner-protocol-validation'
import { checkLoanerReturnCost, initialReturnCostForm, isReturnCostEdited, type LoanerReturnCostForm } from './loaner-return-cost'
import { useLoanerDamageCapture } from './use-loaner-damage-capture'
import { computeLoanerReturnDiff, type LoanerReturnTarget } from './loaner-return-summary'
import { findLoanerReturnJump } from './loaner-return-jump'
import { useLoanerReturnJump } from './use-loaner-return-jump'
import { blockedLoanerKinds, useLoanerChargeDrafts } from './use-loaner-charge-drafts'

function handOverState(booking: LoanerReturnTarget | null) {
  return {
    odometerOut: booking?.odometerOut ?? null,
    fuelOut: booking?.fuelOut ?? null,
    damageNotesOut: booking?.damageNotesOut ?? null,
  }
}

function nextCostForm(preview: LoanerReturnCostPreview | undefined, previous: LoanerReturnCostForm | null) {
  if (!preview) return null
  return { ...initialReturnCostForm(preview), ...(previous && { bearer: previous.bearer, reason: previous.reason }) }
}

/** False when the cost block cannot be saved; says why, unless the field itself already does. */
function acceptCost(costForm: LoanerReturnCostForm | null, preview: LoanerReturnCostPreview | undefined, t: TFunction<'workshop'>) {
  const check = preview && costForm ? checkLoanerReturnCost(costForm, preview) : 'ok'
  if (check === 'ok') return true
  // A malformed amount is flagged inline at the field; an empty one is not, so it keeps the toast.
  if (check !== 'amountInvalid' || costForm?.amount.trim() === '') toast.error(t(`loaner.toast.cost.${check}`))
  return false
}

/** Form state, live hand-over diff and validation of the return dialog. */
export function useLoanerReturnForm(booking: LoanerReturnTarget | null, preview: LoanerReturnCostPreview | undefined) {
  const { t } = useTranslation('workshop')
  const [odometer, setOdometerValue] = useState('')
  const initialFuel = String(booking?.fuelOut ?? '')
  const [fuel, setFuelValue] = useState(initialFuel)
  const [damageNotes, setDamageNotes] = useState('')
  const damage = useLoanerDamageCapture()
  const charges = useLoanerChargeDrafts(blockedLoanerKinds(preview))
  const [errors, setErrors] = useState<LoanerProtocolErrors>({})
  const [serverOdometerError, setServerOdometerError] = useState<string | null>(null)
  const [serverAmountError, setServerAmountError] = useState<string | null>(null)
  const [costForm, setCostFormValue] = useState<LoanerReturnCostForm | null>(null)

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
    // Another return time brings another proposal; the chosen payer and reason stay.
    setCostFormValue((previous) => nextCostForm(preview, previous))
  }, [preview])

  const diff = computeLoanerReturnDiff({
    ...handOverState(booking),
    odometer,
    fuel,
    damageNotes,
  })

  function checkFields() {
    setServerOdometerError(null)
    setServerAmountError(null)
    const fieldErrors = validateLoanerProtocol({ odometer, fuel, minOdometer: booking?.odometerOut })
    setErrors(fieldErrors)
    if (hasLoanerProtocolErrors(fieldErrors)) return false
    if (!jump.validate()) return false
    return acceptCost(costForm, preview, t)
  }

  /** The damages to save when the whole form is complete, else null. */
  function validate() {
    const fieldsOk = checkFields()
    const drafts = damage.collect({ focus: fieldsOk })
    const chargesOk = charges.validate()
    return fieldsOk && chargesOk ? drafts : null
  }

  const dirty = [odometer, damageNotes, damage.dirty, charges.dirty, fuel !== initialFuel, isReturnCostEdited(costForm, preview)].some(Boolean)

  return { odometer, setOdometer, fuel, setFuel, damageNotes, setDamageNotes, damage, charges, dirty, errors, serverOdometerError, setServerOdometerError, serverAmountError, setServerAmountError, costForm, setCostForm, diff, validate, jump }
}
