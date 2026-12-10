import { useTranslation } from 'react-i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Wrench } from 'lucide-react'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import type { WorkshopSearchResponse } from '@/api/types'
import { IntakeWriteGate } from './IntakeWriteGate'

type SearchVehicle = WorkshopSearchResponse['data']['vehicles'][number]

interface IntakeVehicleCardProps {
  vehicle: SearchVehicle
  canCreateOrder: boolean
  onService: (vehicle: { id: string, description: string, customerId: string }) => void
}

/** Vehicle hit of the intake search with its owner and "Service starten". */
export function IntakeVehicleCard({ vehicle, canCreateOrder, onService }: IntakeVehicleCardProps) {
  const { t } = useTranslation('workshop')
  const owner = vehicle.customer
  return (
    <Card className="hover:bg-muted/50 transition-colors">
      <CardContent className="p-4 flex justify-between items-center">
        <div>
          <div className="font-bold">{formatVehicleLabel(vehicle)}</div>
          <div className="text-sm text-muted-foreground">
            {t('intakeDashboard.vehicleMeta', { vin: vehicle.vin, plate: vehicle.plate })}
          </div>
          {owner && (
            <div className="text-sm mt-1">
              {t('intakeDashboard.owner', { name: `${owner.first_name} ${owner.last_name}` })}
            </div>
          )}
        </div>
        <IntakeWriteGate allowed={canCreateOrder}>
          <Button
            size="sm"
            data-action-id={ENTITY_ACTION_IDS.vehicleStartService}
            onClick={() => owner && onService({ id: vehicle.id, description: formatVehicleLabel(vehicle), customerId: owner.id })}
            disabled={!owner}
          >
            <Wrench className="mr-2 h-3 w-3" /> {t('intakeDashboard.startService')}
          </Button>
        </IntakeWriteGate>
      </CardContent>
    </Card>
  )
}
