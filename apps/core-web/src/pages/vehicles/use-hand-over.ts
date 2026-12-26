import { useMemo, useState } from 'react'
import { useAccess } from '@/access/use-access'
import { useVehicleParties } from '@/api/vehicles'
import { canManageVehicleParties } from '@/features/actions/action-role-predicates'
import { partiesEndingOn } from './hand-over-parties'
import { todayIsoDay } from './vehicle-owner-handover'

/** The parties of a car that a handover on `day` ends, and those the user keeps. */
export function useHandOver(vehicleId: string, day: string = todayIsoDay()) {
  // Only who may keep a party asks for them: a read-only view (ACCOUNTING) has no right to the list.
  const canKeep = canManageVehicleParties(useAccess())
  const parties = useVehicleParties(canKeep ? vehicleId : '').data?.data
  const [chosen, setKeepIds] = useState<string[]>([])
  const ending = useMemo(() => partiesEndingOn(parties, day, todayIsoDay()), [parties, day])
  const keepIds = useMemo(() => chosen.filter((id) => ending.some((party) => party.id === id)), [chosen, ending])
  return { ending, keepIds, setKeepIds }
}
