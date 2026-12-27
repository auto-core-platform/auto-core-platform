import { useQuery } from '@tanstack/react-query'
import { checkPurchaseVin, type VehiclePurchase } from '@/api/vehicle-stock'

/** The stored car with this VIN that receiving the purchase would take into stock; empty when there is none. */
export function usePurchaseKnownVehicle(vin: string, purchase: Pick<VehiclePurchase, 'status'> | undefined): string {
  const isDraft = !purchase || purchase.status === 'DRAFT'
  const normalized = vin.trim().toUpperCase()
  const { data } = useQuery({
    queryKey: ['vehicle-purchase', 'known-vehicle', normalized],
    queryFn: () => checkPurchaseVin(normalized),
    // A shorter entry is still being typed.
    enabled: isDraft && normalized.length === 17,
  })
  return (isDraft && data?.knownVehicleId) || ''
}
