import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import {
  isPlannerSearchEmpty,
  plannerCustomerDisplayName,
  type PlannerSearchResults,
  type PlannerSearchVehicle,
} from '@/features/workshop/planner/planner-search-results'

type PlannerSearchResultListProps = {
  /** `null`: the chosen vehicle was the only hit, so nothing is left to list. */
  results: PlannerSearchResults | null
  selectedId: string | undefined
  onSelect: (vehicle: PlannerSearchVehicle) => void
  listRef?: RefObject<HTMLUListElement | null>
}

const rowClass = (selected: boolean) =>
  `min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-muted/50 ${selected ? 'bg-muted' : ''}`

function VehicleButton({
  vehicle,
  selected,
  onSelect,
  showOwner,
}: {
  vehicle: PlannerSearchVehicle
  selected: boolean
  onSelect: (vehicle: PlannerSearchVehicle) => void
  showOwner: boolean
}) {
  const { t } = useTranslation('workshop')
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={rowClass(selected)}
      onClick={() => onSelect(vehicle)}>
      <span className="font-medium">{formatVehicleLabel(vehicle)}</span>
      {vehicle.plate && (
        <span className="text-muted-foreground">
          {formatVehicleLabel(vehicle) ? ' · ' : ''}
          {vehicle.plate}
        </span>
      )}
      {showOwner && vehicle.customer && (
        <span className="block text-xs text-muted-foreground">
          {plannerCustomerDisplayName(vehicle.customer, t('planner.createSheet.customerUnnamed'))}
        </span>
      )}
    </button>
  )
}

export function PlannerSearchResultList({
  results,
  selectedId,
  onSelect,
  listRef,
}: PlannerSearchResultListProps) {
  const { t } = useTranslation('workshop')
  if (!results) return null
  if (isPlannerSearchEmpty(results)) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="planner-search-empty">
        {t('planner.createSheet.noResults')}
      </p>
    )
  }
  return (
    <ul ref={listRef} className="max-h-60 divide-y overflow-y-auto rounded-md border border-border">
      {results.customers.map(({ customer, vehicles }) => {
        const name = plannerCustomerDisplayName(customer, t('planner.createSheet.customerUnnamed'))
        return (
        <li key={`customer-${customer.id}`} data-testid="planner-search-customer">
          <p className="bg-muted/30 px-3 py-2 text-sm font-medium">
            {name}
            {customer.phone && name !== customer.phone.trim() && (
              <span className="font-normal text-muted-foreground"> · {customer.phone}</span>
            )}
          </p>
          {vehicles.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              {t('planner.createSheet.customerNoVehicle')}
            </p>
          ) : (
            <ul className="divide-y pl-3">
              {vehicles.map((vehicle) => (
                <li key={vehicle.id}>
                  <VehicleButton
                    vehicle={vehicle}
                    selected={selectedId === vehicle.id}
                    onSelect={onSelect}
                    showOwner={false}
                  />
                </li>
              ))}
            </ul>
          )}
        </li>
        )
      })}
      {results.vehicles.map((vehicle) => (
        <li key={vehicle.id}>
          <VehicleButton
            vehicle={vehicle}
            selected={selectedId === vehicle.id}
            onSelect={onSelect}
            showOwner
          />
        </li>
      ))}
    </ul>
  )
}
