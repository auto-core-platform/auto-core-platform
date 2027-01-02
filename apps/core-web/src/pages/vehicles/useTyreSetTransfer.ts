import { useState } from 'react'
import { useUpdateVehicle } from '@/api/vehicles'
import type { ClearedCustomField } from '@/components/custom-fields/cleared-fields'
import type { Customer } from '@/api/types'
import type { TyreSetTransfer } from '@/features/tyre-storage/TransferTyreSetsPrompt'
import { getCustomerName, type VehicleDetailResponse } from './vehicle-detail-model'

type UpdateInput = Parameters<ReturnType<typeof useUpdateVehicle>['mutateAsync']>[0]

/**
 * The vehicle update of a Halterwechsel. After one from one customer to another it asks whether the stored
 * wheels move too.
 */
export function useVehicleHandOver(vehicle: VehicleDetailResponse) {
  const update = useUpdateVehicle()
  const [transfer, setTransfer] = useState<TyreSetTransfer | null>(null)
  return {
    isPending: update.isPending,
    handOver: async (input: UpdateInput, to: Customer | null) => {
      const saved = await update.mutateAsync(input)
      const from = vehicle.customer
      setTransfer(from && to ? { fromId: from.id, fromName: getCustomerName(from), toId: to.id } : null)
      return saved as { cleared_custom_fields?: ClearedCustomField[] } | undefined
    },
    transferProps: { vehicleId: vehicle.id, transfer, onClose: () => setTransfer(null) },
  }
}
