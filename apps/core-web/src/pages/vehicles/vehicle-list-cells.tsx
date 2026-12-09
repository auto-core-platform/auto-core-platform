import { useTranslation } from 'react-i18next'

import { InteractionErrorMarker } from '@/components/data-table/data-table-states'
import { ExistingVehicleLink, parseVinDuplicate } from '@/components/vehicles/vehicle-vin-duplicate'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'

type PendingVehicle = PendingCreateRow<{ id: string; vehicle: string }>

type Props = {
  row: PendingVehicle
  onDismiss: (localId: string) => void
  /** Takes a create refused because the VIN is taken back into the dialog. */
  onEdit: (localId: string) => void
}

/** Failed create: the marker with Dismiss; when the VIN is taken it also links that vehicle and offers Edit. */
function VehicleCreateFailure({ row, onDismiss, onEdit }: Props) {
  const { t } = useTranslation('vehicles')
  const existing = parseVinDuplicate(row.pendingError)
  return (
    <InteractionErrorMarker
      message={row.pendingFailure ?? ''}
      action={existing ? { label: t('dialog.editEntries'), onClick: () => onEdit(row.id) } : undefined}
      onDismiss={() => onDismiss(row.id)}
    >
      {existing ? <ExistingVehicleLink vehicleId={existing.id} /> : null}
    </InteractionErrorMarker>
  )
}

/** Make and model cell; a refused create keeps the entered name and shows the failure marker. */
export function VehicleNameCell(props: Props) {
  const { row } = props
  if (!row.pendingFailure) return row.vehicle
  return (
    <div className="space-y-2">
      <div>{row.vehicle}</div>
      <VehicleCreateFailure {...props} />
    </div>
  )
}
