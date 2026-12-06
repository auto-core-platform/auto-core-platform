import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { useVehicle } from '@/api/vehicles'
import { useActionAccess } from '@/features/actions/use-action-access'
import { createVehicleRowActions } from '@/features/actions/vehicle-row-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { vehicleToListRow } from './VehiclePeekContent'

export function useVehiclePeekSheetData(peekId: string | null) {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const { data: vehicle, isLoading } = useVehicle(peekId ?? '')
  const access = useActionAccess()

  const listRow = useMemo(() => (vehicle ? vehicleToListRow(vehicle) : null), [vehicle])
  const actionDefinitions = useMemo(() => createVehicleRowActions(t), [t])
  const runContext = useMemo(() => ({ navigate, t }), [navigate, t])

  const openInFullHref = peekId
    ? APP_ROUTE_PATHS.vehicleDetail.replace(':id', peekId)
    : APP_ROUTE_PATHS.vehicles

  const title = vehicle
    ? formatVehicleLabel(vehicle)
    : t('peek.titleFallback')

  return {
    t,
    vehicle,
    isLoading,
    access,
    listRow,
    actionDefinitions,
    runContext,
    openInFullHref,
    title,
  }
}
