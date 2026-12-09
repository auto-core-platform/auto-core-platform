import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'

/** The vehicle (and owner) currently chosen for the new order, also shown when it came from the URL. */
export function PlannerSelectedVehicle({ vehicle }: { vehicle: PlannerSearchVehicle }) {
  return (
    <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" data-testid="planner-selected-vehicle">
      <span className="font-medium">{formatVehicleLabel(vehicle)}</span>
      {vehicle.plate && <span className="text-muted-foreground"> · {vehicle.plate}</span>}
      {vehicle.customer && (
        <span className="block text-xs text-muted-foreground">
          {vehicle.customer.first_name} {vehicle.customer.last_name}
        </span>
      )}
    </p>
  )
}
