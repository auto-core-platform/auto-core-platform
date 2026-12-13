import { useTranslation } from 'react-i18next'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { Card, CardContent } from '@/components/ui/card'
import type { WorkshopSearchResponse } from '@/api/types'
import { IntakeActiveOrderLine, IntakeVehicleAction } from './IntakeVehicleOrder'
import { formatMakeModelYear, IntakeLastVisit, IntakePhoneLink, IntakePlate } from './IntakeVehicleFacts'

type SearchVehicle = WorkshopSearchResponse['data']['vehicles'][number]

interface IntakeVehicleCardProps {
  vehicle: SearchVehicle
  canCreateOrder: boolean
  onService: (vehicle: { id: string, description: string, customerId: string }) => void
  active?: boolean
}

/** Vehicle hit of the intake search with its owner and "Service starten". */
export function IntakeVehicleCard({ vehicle, canCreateOrder, onService, active }: IntakeVehicleCardProps) {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  const owner = vehicle.customer
  return (
    <Card className={`hover:bg-muted/50 transition-colors ${active ? 'ring-2 ring-ring' : ''}`} aria-current={active || undefined}>
      <CardContent className="p-4 flex flex-wrap justify-between items-center gap-2">
        <div className="min-w-0">
          <IntakePlate plate={vehicle.plate} className="block text-lg font-bold" />
          <div className="text-sm font-medium">{formatMakeModelYear(vehicle)}</div>
          <div className="text-sm text-muted-foreground">
            {t('intakeDashboard.vin', { vin: vehicle.vin?.trim() || tCommon('placeholders.missing') })}
          </div>
          <IntakeLastVisit visit={vehicle.last_visit} />
          <IntakeActiveOrderLine order={vehicle.active_order} />
          {owner && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-sm">
              <span>{t('intakeDashboard.owner', { name: `${owner.first_name} ${owner.last_name}` })}</span>
              <IntakePhoneLink phone={owner.phone} />
            </div>
          )}
        </div>
        <IntakeVehicleAction
          order={vehicle.active_order}
          canCreateOrder={canCreateOrder}
          disabled={!owner}
          idleLabel={t('intakeDashboard.startService')}
          onStart={() => owner && onService({ id: vehicle.id, description: formatVehicleLabel(vehicle), customerId: owner.id })}
        />
      </CardContent>
    </Card>
  )
}
