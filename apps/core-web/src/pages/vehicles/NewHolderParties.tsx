import { useVehicle } from '@/api/vehicles'
import { HandOverParties } from './HandOverParties'
import { isFirstHolder } from './hand-over-parties'
import { useHandOver } from './use-hand-over'

type NewHolderPartiesProps = {
  vehicleId: string
  keepIds: readonly string[]
  onKeepChange: (keepIds: string[]) => void
}

/** What ends when a car without a holder gets one (AUT-4697); nothing for the first holder it ever had. */
export function NewHolderParties({ vehicleId, keepIds, onKeepChange }: NewHolderPartiesProps) {
  const vehicle = useVehicle(vehicleId).data
  const { ending, parties } = useHandOver(vehicleId)
  if (!vehicle || isFirstHolder(vehicle, parties)) return null
  return <HandOverParties parties={ending} keepIds={keepIds} onKeepChange={onKeepChange} />
}
