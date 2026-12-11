import { useState } from 'react'
import { useLoanerVehicleDamages } from '@/api/loaner-vehicles'
import { toDamagePayload, type LoanerDamageDraft } from './loaner-damage'

/** Hand-over damage state: new drafts plus the confirmation of the known damages (required when some exist). */
export function useLoanerHandoverDamage(vehicleId: string | null | undefined) {
  const [drafts, setDrafts] = useState<LoanerDamageDraft[]>([])
  const [confirmed, setConfirmedState] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const known = useLoanerVehicleDamages(vehicleId)
  const knownCount = known.data?.data.length ?? 0

  function setConfirmed(value: boolean) {
    setConfirmedState(value)
    if (value) setUnconfirmed(false)
  }

  function reset() {
    setDrafts([])
    setConfirmedState(false)
    setUnconfirmed(false)
  }

  /** False while known damages are loading, failed to load, or are not confirmed (flags the checkbox). */
  function validate() {
    if (known.isLoading || known.isError) return false
    const missing = knownCount > 0 && !confirmed
    setUnconfirmed(missing)
    return !missing
  }

  return {
    drafts,
    setDrafts,
    confirm: { checked: confirmed, onChange: setConfirmed, error: unconfirmed },
    payload: () => toDamagePayload(drafts),
    reset,
    validate,
  }
}
