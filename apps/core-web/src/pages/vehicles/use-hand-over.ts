import { useCallback, useMemo, useState } from 'react'
import { useAccess } from '@/access/use-access'
import { useVehicleParties } from '@/api/vehicles'
import { canManageVehicleParties } from '@/features/actions/action-role-predicates'
import { partiesEndingOn } from './hand-over-parties'
import { todayIsoDay } from './vehicle-owner-handover'

/** The parties of a car that a handover on `day` ends, and those the user keeps. Nothing ends once it is not `active`. */
export function useHandOver(vehicleId: string, day: string = todayIsoDay(), active = true) {
  // Only who may keep a party asks for them: a read-only view (ACCOUNTING) has no right to the list.
  const canKeep = canManageVehicleParties(useAccess())
  const parties = useVehicleParties(canKeep && active ? vehicleId : '').data?.data
  const [chosen, setKeepIds] = useState<string[]>([])
  const ending = useMemo(() => partiesEndingOn(parties, day, todayIsoDay()), [parties, day])
  const keepIds = useMemo(() => chosen.filter((id) => ending.some((party) => party.id === id)), [chosen, ending])
  // Keeps the empty array: a dialog opened from an effect would loop on a new one.
  const resetKeep = useCallback(() => setKeepIds((current) => (current.length > 0 ? [] : current)), [])
  const notKept = useMemo(() => ending.filter((party) => !keepIds.includes(party.id)), [ending, keepIds])
  const keepPayload = keepIds.length > 0 ? { keep_party_ids: keepIds } : {}
  return { parties, ending, notKept, keepIds, keepPayload, setKeepIds, resetKeep }
}
