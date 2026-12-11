import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReturnLoanerBooking, type LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import type { LoanerReturnTarget } from './loaner-return-summary'
import { getErrorMessage } from '@/lib/error-utils'
import { toDamagePayload, type LoanerDamageDraft } from './loaner-damage'
import { buildReturnCostPayload, type LoanerReturnCostForm } from './loaner-return-cost'

type Input = {
  booking: LoanerReturnTarget | null
  preview: LoanerReturnCostPreview | undefined
  costForm: LoanerReturnCostForm | null
  values: { odometer: string; fuel: string; damageNotes: string; damageDrafts: LoanerDamageDraft[] }
  validate: () => boolean
  onClose: () => void
  /** New damage was recorded: the caller offers follow-up actions instead of closing. */
  onDamageRecorded: (vehicleId: string, count: number) => void
}

function buildReturnPayload(
  values: Input['values'],
  preview: LoanerReturnCostPreview | undefined,
  costForm: LoanerReturnCostForm | null,
) {
  const cost = preview && costForm ? buildReturnCostPayload(costForm, preview) : {}
  return {
    odometerIn: Number(values.odometer),
    fuelIn: Number(values.fuel),
    damageNotesIn: values.damageNotes.trim() || undefined,
    newDamages: toDamagePayload(values.damageDrafts),
    ...cost,
  }
}

function returnSavedToast(feeOutcome: string | undefined) {
  return feeOutcome === 'ORDER_INVOICED'
    ? ({ level: 'warning', key: 'loaner.toast.returnOrderInvoiced' } as const)
    : ({ level: 'success', key: 'loaner.toast.returnSuccess' } as const)
}

/** Submit handler of the return dialog: validates, saves and reports the outcome. */
export function useLoanerReturnSubmit({ booking, preview, costForm, values, validate, onClose, onDamageRecorded }: Input) {
  const { t } = useTranslation('workshop')
  const returnLoaner = useReturnLoanerBooking()

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!booking || !validate()) return
    try {
      const result = await returnLoaner.mutateAsync({
        id: booking.id,
        data: buildReturnPayload(values, preview, costForm),
      })
      const saved = returnSavedToast(result?.feeOutcome)
      toast[saved.level](t(saved.key))
      if (result?.newDamageCount) onDamageRecorded(result.loanerVehicleId, result.newDamageCount)
      else onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.returnFailed')))
    }
  }

  return { handleSubmit, isPending: returnLoaner.isPending }
}
