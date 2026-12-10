import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { usePatchVehicleStock, type PatchVehicleStockInput } from '@/api/vehicle-stock'
import type { VehicleRegulatoryValues } from '@/components/vehicles/VehicleRegulatorySection'
import { isVehicleStockPatchOptimisticEligible } from '@/features/interaction/customer-vehicle-update-eligibility'
import { useOptimisticFieldSave } from '@/features/interaction/use-optimistic-field-save'
import { getErrorMessage } from '@/lib/error-utils'

export type StockDescriptiveField = 'mileage' | 'color' | 'key_number' | 'registration_certificate_no'

function toStockPatch(field: StockDescriptiveField, value: string): PatchVehicleStockInput {
  return field === 'mileage' ? { mileage: Number(value) || 0 } : { [field]: value }
}

/**
 * Saves of the stock detail. Descriptive fields are optimistic with an error marker; regulatory fields and the
 * reservation wait for the server, and the reservation picker shows the pending state (ADR-0036 R1).
 */
export function useVehicleStockFieldSaves(vehicleId: string) {
  const { t } = useTranslation('vehicleStock')
  const patchStock = usePatchVehicleStock(vehicleId)
  const [reserving, setReserving] = useState(false)
  const descriptiveSave = useOptimisticFieldSave<StockDescriptiveField, string>({
    save: (field, value) => patchStock.mutateAsync(toStockPatch(field, value)),
    isOptimistic: (field, value) => isVehicleStockPatchOptimisticEligible(toStockPatch(field, value)),
    successMessage: t('shared.saved'),
    failureMessage: t('stockDetail.saveFailed'),
  })

  const saveServerConfirmed = async (patch: PatchVehicleStockInput): Promise<boolean> => {
    try {
      await patchStock.mutateAsync(patch)
      toast.success(t('shared.saved'))
      return true
    } catch (error) {
      toast.error(getErrorMessage(error, t('stockDetail.saveFailed')))
      return false
    }
  }
  /** Reservation write (customer, validity, note, deposit, or a release); resolves to whether the server saved it. */
  const reserve = async (patch: PatchVehicleStockInput): Promise<boolean> => {
    setReserving(true)
    try {
      return await saveServerConfirmed(patch)
    } finally {
      setReserving(false)
    }
  }
  const saveRegulatory = (patch: Partial<VehicleRegulatoryValues>) =>
    saveServerConfirmed(patch as PatchVehicleStockInput)

  return { descriptiveSave, reserving, reserve, saveRegulatory }
}
