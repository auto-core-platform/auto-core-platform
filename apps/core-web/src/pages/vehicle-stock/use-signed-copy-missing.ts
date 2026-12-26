import { usePurchaseContract } from '@/api/vehicle-purchase-contract'
import type { VehiclePurchase } from '@/api/vehicle-stock'

/**
 * Whether a direct draft purchase would be received without its signed contract. Unknown counts as
 * "no": the warning never claims a gap it has not read. It never blocks receiving (AUT-4509).
 */
export function useSignedCopyMissing(purchase: VehiclePurchase | undefined): boolean {
  const applies =
    purchase !== undefined && purchase.status === 'DRAFT' && (purchase.acquisition_kind ?? 'DIRECT') === 'DIRECT'
  const { data } = usePurchaseContract(purchase?.id ?? '', applies)
  return applies && data !== undefined && !data.signed_copy
}
