import { useTranslation } from 'react-i18next'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { Card, CardContent } from '@/components/ui/card'
import type { WorkshopSearchResponse } from '@/api/types'
import { IntakeActiveOrderLine, IntakeVehicleAction, isScheduledOrder } from './IntakeVehicleOrder'
import { IntakeNoOwnerHint, type IntakeOwnerlessVehicle } from './IntakeAssignOwner'

type SearchVehicle = WorkshopSearchResponse['data']['vehicles'][number]

interface IntakeVehicleCardProps {
  vehicle: SearchVehicle
  canCreateOrder: boolean
  canAssignOwner: boolean
  onAssignOwner: (vehicle: IntakeOwnerlessVehicle) => void
  onService: (vehicle: { id: string, description: string, customerId: string }) => void
}

/** Vehicle hit of the intake search with its owner and "Service starten". */
export function IntakeVehicleCard({ vehicle, canCreateOrder, canAssignOwner, onAssignOwner, onService }: IntakeVehicleCardProps) {
  const { t } = useTranslation('workshop')
  const owner = vehicle.customer
  return (
    <Card className="hover:bg-muted/50 transition-colors">
      <CardContent className="p-4 flex flex-wrap justify-between items-center gap-2">
        <div className="min-w-0">
          <div className="font-bold">{formatVehicleLabel(vehicle)}</div>
          <div className="text-sm text-muted-foreground">
            {t('intakeDashboard.vehicleMeta', { vin: vehicle.vin, plate: vehicle.plate })}
          </div>
          <IntakeActiveOrderLine order={vehicle.active_order} />
          {owner ? (
            <div className="text-sm mt-1">
              {t('intakeDashboard.owner', { name: `${owner.first_name} ${owner.last_name}` })}
            </div>
          ) : (
            <IntakeNoOwnerHint
              canAssign={canAssignOwner}
              onAssign={() => onAssignOwner({ id: vehicle.id, description: formatVehicleLabel(vehicle) })}
            />
          )}
        </div>
        {(owner || (vehicle.active_order && !isScheduledOrder(vehicle.active_order))) && (
          <IntakeVehicleAction
            order={vehicle.active_order}
            canCreateOrder={canCreateOrder}
            idleLabel={t('intakeDashboard.startService')}
            onStart={() => owner && onService({ id: vehicle.id, description: formatVehicleLabel(vehicle), customerId: owner.id })}
          />
        )}
      </CardContent>
    </Card>
  )
}
