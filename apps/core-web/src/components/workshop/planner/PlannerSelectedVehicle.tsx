import { useTranslation } from 'react-i18next'
import { plannerCustomerDisplayName } from '@/features/workshop/planner/planner-search-results'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'

/** The vehicle (and owner) currently chosen for the new order, also shown when it came from the URL. */
export function PlannerSelectedVehicle({ vehicle }: { vehicle: PlannerSearchVehicle }) {
  const { t } = useTranslation('workshop')
  return (
    <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" data-testid="planner-selected-vehicle">
      <span className="font-medium">{formatVehicleLabel(vehicle)}</span>
      {vehicle.plate && (
        <span className="text-muted-foreground">
          {formatVehicleLabel(vehicle) ? ' · ' : ''}
          {vehicle.plate}
        </span>
      )}
      <span className="block text-xs text-muted-foreground">
        {vehicle.customer
          ? plannerCustomerDisplayName(vehicle.customer, t('planner.createSheet.customerUnnamed'))
          : t('planner.createSheet.vehicleNoCustomer')}
      </span>
    </p>
  )
}
