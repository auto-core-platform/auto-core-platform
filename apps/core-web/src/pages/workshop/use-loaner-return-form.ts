import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import { hasLoanerProtocolErrors, validateLoanerProtocol, type LoanerProtocolErrors } from './loaner-protocol-validation'
import { checkLoanerReturnCost, initialReturnCostForm, type LoanerReturnCostForm } from './loaner-return-cost'
import type { LoanerDamageDraft } from './loaner-damage'
import type { LoanerLimitIssues } from './loaner-limit-issues'
import { computeLoanerReturnDiff, type LoanerReturnTarget } from './loaner-return-summary'

/** Form state, live hand-over diff and validation of the return dialog. */
export function useLoanerReturnForm(booking: LoanerReturnTarget | null, preview: LoanerReturnCostPreview | undefined) {
  const { t } = useTranslation('workshop')
  const [odometer, setOdometerValue] = useState('')
  const [fuel, setFuel] = useState(booking?.fuelOut != null ? String(booking.fuelOut) : '')
  const [damageNotes, setDamageNotes] = useState('')
  const [damageDrafts, setDamageDrafts] = useState<LoanerDamageDraft[]>([])
  const [errors, setErrors] = useState<LoanerProtocolErrors>({})
  const [costForm, setCostFormValue] = useState<LoanerReturnCostForm | null>(null)
  const [limitIssues, setLimitIssues] = useState<LoanerLimitIssues>({})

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

  function setOdometer(value: string) {
    setOdometerValue(value)
    setLimitIssues((issues) => ({ ...issues, odometerIn: undefined }))
  }

  function setCostForm(value: LoanerReturnCostForm | null) {
    setCostFormValue(value)
    setLimitIssues((issues) => ({ ...issues, feeCents: undefined }))
  }

  function validate() {
    const fieldErrors = validateLoanerProtocol({ odometer, fuel, minOdometer: booking?.odometerOut })
    setErrors(fieldErrors)
    if (hasLoanerProtocolErrors(fieldErrors)) return false
    const check = preview && costForm ? checkLoanerReturnCost(costForm, preview) : 'ok'
    if (check !== 'ok') {
      toast.error(t(`loaner.toast.cost.${check}`))
      return false
    }
    return true
  }

  return { odometer, setOdometer, fuel, setFuel, damageNotes, setDamageNotes, damageDrafts, setDamageDrafts, errors, costForm, setCostForm, limitIssues, setLimitIssues, diff, validate }
}
