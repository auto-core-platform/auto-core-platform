import { Fragment, type ReactNode, type RefObject } from 'react'
import type { TFunction } from 'i18next'
import type { Customer } from '@/api/types'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { Button } from '@/components/ui/button'
import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import {
  plannerCustomerDisplayName,
  type PlannerSearchVehicle,
} from '@/features/workshop/planner/planner-search-results'
import { formatCustomerNameWithContact } from '@/lib/format-customer-name'
import type { IntakeVehicleSearch } from './use-intake-vehicle-search'

type WorkshopT = TFunction<'workshop'>

type IntakeVehicleHitsProps = {
  t: WorkshopT
  search: IntakeVehicleSearch
  selectedVehicleId?: string
  onSelectVehicle: (vehicle: PlannerSearchVehicle) => void
  /** Registers a car for a found customer without one; left out where no car can be registered (§57a intake). */
  onNewVehicleFor?: (customer: Customer) => void
  listRef: RefObject<HTMLDivElement | null>
}

/** A customer can have only a phone number or an e-mail, so the row is never without a name. */
function customerHitName(t: WorkshopT, customer: Customer): string {
  return formatCustomerNameWithContact(customer) || plannerCustomerDisplayName(customer, t('planner.createSheet.customerUnnamed'))
}

function VehicleHitButton({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`w-full break-words text-left px-3 py-2 border-b last:border-b-0 hover:bg-accent ${selected ? 'bg-accent' : ''}`}
    >
      {children}
    </button>
  )
}

function CustomerHitName({ name, customer }: { name: string; customer: Customer }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
      <span className="min-w-0">{name}</span>
      <CustomerBlockBadge blockLevel={customer.block_level} blockReason={customer.block_reason} />
    </div>
  )
}

function CustomerHitPhone({ name, phone }: { name: string; phone?: string | null }) {
  if (!phone || phone.trim() === name) return null
  return <div className="text-xs text-muted-foreground">{phone}</div>
}

function CustomerWithoutVehicle({ t, customer, onNewVehicleFor }: { t: WorkshopT; customer: Customer; onNewVehicleFor?: (customer: Customer) => void }) {
  const name = customerHitName(t, customer)
  return (
    <div className="space-y-1 break-words px-3 py-2 border-b last:border-b-0" data-testid="intake-customer-without-vehicle">
      <CustomerHitName name={name} customer={customer} />
      <CustomerHitPhone name={name} phone={customer.phone} />
      {onNewVehicleFor ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11"
          data-action-exempt="ui-state"
          aria-label={t('orderIntake.newVehicleFor', { name })}
          onClick={() => onNewVehicleFor(customer)}
        >
          {t('orderIntake.newVehicle')}
        </Button>
      ) : (
        <div className="text-xs text-muted-foreground">{t('planner.createSheet.customerNoVehicle')}</div>
      )}
    </div>
  )
}

function SearchNote({ t, search }: { t: WorkshopT; search: IntakeVehicleSearch }) {
  if (search.isLoading) return <div className="p-3 text-sm text-muted-foreground">{t('orderIntake.searching')}</div>
  if (search.failed) return <div role="alert" className="p-3 text-sm text-destructive">{t('orderIntake.searchFailed')}</div>
  if (search.noHits) return <div className="p-3 text-sm text-muted-foreground">{t('orderIntake.noVehicles')}</div>
  return null
}

/** The hits of "Bestand suchen": found customers with their cars first, then the cars found by plate or VIN (AUT-4824). */
export function IntakeVehicleHits({ t, search, selectedVehicleId, onSelectVehicle, onNewVehicleFor, listRef }: IntakeVehicleHitsProps) {
  const { results } = search
  return (
    <div className="border rounded-lg">
      <div className="px-3 py-2 border-b text-sm font-medium">{t('orderIntake.vehicles')}</div>
      <div ref={listRef} className="max-h-56 overflow-auto">
        <SearchNote t={t} search={search} />
        {results.customers.map(({ customer, vehicles }) => {
          if (vehicles.length === 0) {
            return <CustomerWithoutVehicle key={customer.id} t={t} customer={customer} onNewVehicleFor={onNewVehicleFor} />
          }
          const name = customerHitName(t, customer)
          return (
            <Fragment key={customer.id}>
              {vehicles.map((vehicle) => (
                <VehicleHitButton key={vehicle.id} selected={selectedVehicleId === vehicle.id} onClick={() => onSelectVehicle(vehicle)}>
                  <CustomerHitName name={name} customer={customer} />
                  <div className="text-sm">{joinLabelParts([vehicle.plate || vehicle.vin, formatVehicleLabel(vehicle)])}</div>
                  <CustomerHitPhone name={name} phone={customer.phone} />
                </VehicleHitButton>
              ))}
            </Fragment>
          )
        })}
        {results.vehicles.map((vehicle) => (
          <VehicleHitButton key={vehicle.id} selected={selectedVehicleId === vehicle.id} onClick={() => onSelectVehicle(vehicle)}>
            <div className="text-sm font-medium">
              {formatVehicleLabel(vehicle)}
            </div>
            <div className="text-xs text-muted-foreground">
              {t('orderIntake.vehicleMeta', {
                vin: vehicle.vin || t('orderIntake.na'),
                plate: vehicle.plate || t('orderIntake.na'),
              })}
            </div>
            <div className="text-xs text-muted-foreground">
              {vehicle.customer
                ? t('orderIntake.customerLabel', { name: formatCustomerNameWithContact(vehicle.customer) })
                : t('orderIntake.noCustomer')}
            </div>
          </VehicleHitButton>
        ))}
      </div>
    </div>
  )
}
