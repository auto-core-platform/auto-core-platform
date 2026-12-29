import { useEffect, useMemo } from 'react'

import { vehicleFileStore } from '@/api/workshop/order-files'
import { VEHICLE_FILE_PERMISSIONS } from '@/features/actions/order-document-actions'
import type { FileArea } from '@/features/documents/file-area'
import { FilePanel } from '@/features/documents/FilePanel'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getVehicleTitle, type VehicleDetailResponse } from './vehicle-detail-model'

/** AUT-3649: the files of the vehicle and the photos of its workshop orders. */
export function VehicleDocumentsTab({ vehicle }: { vehicle: VehicleDetailResponse }) {
  useEffect(() => {
    void ensureNamespaceLoaded('workshop')
  }, [])
  const label = vehicle.plate || getVehicleTitle(vehicle, vehicle.id)
  const area = useMemo<FileArea>(
    () => ({ store: vehicleFileStore(vehicle.id), entity: 'vehicle', id: vehicle.id, label, permissions: VEHICLE_FILE_PERMISSIONS }),
    [vehicle.id, label],
  )
  return (
    <div data-testid="vehicle-documents">
      <FilePanel area={area} />
    </div>
  )
}
