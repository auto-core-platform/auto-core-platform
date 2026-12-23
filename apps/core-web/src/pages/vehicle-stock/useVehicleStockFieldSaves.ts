import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { usePatchVehicleStock, vehicleStockKeys, type PatchVehicleStockInput } from '@/api/vehicle-stock'
import type { VehicleRegulatoryValues } from '@/components/vehicles/VehicleRegulatorySection'
import { isVehicleStockPatchOptimisticEligible } from '@/features/interaction/customer-vehicle-update-eligibility'
import { useOptimisticFieldSave } from '@/features/interaction/use-optimistic-field-save'
import { getErrorMessage } from '@/lib/error-utils'
import { reservationConflict, type ReservationConflict } from './stock-reservation'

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
  const queryClient = useQueryClient()
  const [reserving, setReserving] = useState(false)
  const descriptiveSave = useOptimisticFieldSave<StockDescriptiveField, string>({
    save: (field, value) => patchStock.mutateAsync(toStockPatch(field, value)),
    isOptimistic: (field, value) => isVehicleStockPatchOptimisticEligible(toStockPatch(field, value)),
    successMessage: t('shared.saved'),
    failureMessage: t('stockDetail.saveFailed'),
  })

  const saveServerConfirmed = async (
    patch: PatchVehicleStockInput,
    handled?: (error: unknown) => Promise<boolean>,
  ): Promise<boolean> => {
    try {
      await patchStock.mutateAsync(patch)
      toast.success(t('shared.saved'))
      return true
    } catch (error) {
      if (!(await handled?.(error))) toast.error(getErrorMessage(error, t('stockDetail.saveFailed')))
      return false
    }
  }
  /** Someone else wrote the reservation first: reload it, and let the caller name it instead of a toast. */
  const showConflict = async (error: unknown, onConflict?: (conflict: ReservationConflict) => void) => {
    const conflict = reservationConflict(error)
    if (!conflict) return false
    await queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    onConflict?.(conflict)
    return Boolean(onConflict)
  }
  /** Reservation write (customer, validity, note, deposit, or a release); resolves to whether the server saved it. */
  const reserve = async (
    patch: PatchVehicleStockInput,
    onConflict?: (conflict: ReservationConflict) => void,
  ): Promise<boolean> => {
    setReserving(true)
    try {
      return await saveServerConfirmed(patch, (error) => showConflict(error, onConflict))
    } finally {
      setReserving(false)
    }
  }
  const saveRegulatory = (patch: Partial<VehicleRegulatoryValues>) =>
    saveServerConfirmed(patch as PatchVehicleStockInput)

  return { descriptiveSave, reserving, reserve, saveRegulatory }
}
