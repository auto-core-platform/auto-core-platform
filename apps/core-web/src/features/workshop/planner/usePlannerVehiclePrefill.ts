import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useVehicle } from '@/api/vehicles'
import type { PlannerSearchVehicle } from './planner-search-results'

/**
 * Loads `?vehicleId` for the planner create sheet (tenant-scoped by the API) and preselects it with its customer.
 * An unknown or foreign id is ignored and reported once with a toast.
 */
export function usePlannerVehiclePrefill(
  vehicleId: string | undefined,
  onLoaded: (vehicle: PlannerSearchVehicle) => void,
  hasSelection = false,
) {
  const { t } = useTranslation('workshop')
  const { data, isError } = useVehicle(vehicleId ?? '')
  const handled = useRef<string | null>(null)

  useEffect(() => {
    if (!vehicleId) {
      handled.current = null
      return
    }
    if (handled.current === vehicleId) return
    if (data) {
      handled.current = vehicleId
      if (!hasSelection) onLoaded({ ...data, customer: data.customer ?? null })
    } else if (isError) {
      handled.current = vehicleId
      toast.error(t('planner.createSheet.toastVehicleNotFound'))
    }
  }, [vehicleId, data, isError, onLoaded, hasSelection, t])
}
