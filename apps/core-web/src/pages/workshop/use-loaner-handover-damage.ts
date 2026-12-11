import { useState } from 'react'
import { useLoanerVehicleDamages } from '@/api/loaner-vehicles'
import { toDamagePayload, type LoanerDamageDraft } from './loaner-damage'

/** Hand-over damage state: new drafts plus the confirmation of the known damages (required when some exist). */
export function useLoanerHandoverDamage(vehicleId: string | null | undefined) {
  const [drafts, setDrafts] = useState<LoanerDamageDraft[]>([])
  const [confirmed, setConfirmedState] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const knownCount = useLoanerVehicleDamages(vehicleId).data?.data.length ?? 0

  function setConfirmed(value: boolean) {
    setConfirmedState(value)
    if (value) setUnconfirmed(false)
  }

  function reset() {
    setDrafts([])
    setConfirmedState(false)
    setUnconfirmed(false)
  }

  /** False (and flags the checkbox) while known damages are not confirmed. */
  function validate() {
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
