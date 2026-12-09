import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useVehicleLookup } from '@/api/vehicle-lookup'
import type { Customer } from '@/api/types'
import {
  applyLookupFields,
  customerSearchTerm,
  findVehicleByVin,
  lookupFieldsFromVehicle,
  type LookupFields,
} from '@/lib/vehicle-lookup'

const VIN_LENGTH = 17

type VehicleLookupProps = {
  /** Owner whose vehicles are offered; none, none offered. */
  customer: Customer | null
  /** The VIN typed into the form; a known VIN fills the empty fields. */
  vin: string
  disabled: boolean
  /** `all`: the user picked a vehicle. `empty`: a typed VIN matched, only empty fields are filled. */
  /** Must be a stable callback (useCallback). */
  onApply: (fields: LookupFields, mode: 'all' | 'empty') => void
}

/** "Fahrzeug wählen oder neu erfassen": offers the customer's vehicles and takes over a typed, known VIN. */
export function VehicleLookup({ customer, vin, disabled, onApply }: VehicleLookupProps) {
  const { t } = useTranslation('vehicleStock')
  const [applied, setApplied] = useState(false)
  const appliedVin = useRef<string | null>(null)
  const customerId = customer?.id ?? null
  const owned = useVehicleLookup(customerSearchTerm(customer), !disabled && customerId !== null)
  const customerVehicles = owned.vehicles.filter((vehicle) => vehicle.customer_id === customerId)

  const typedVin = vin.replace(/\s+/g, '').toUpperCase()
  const vinLookup = useVehicleLookup(typedVin, !disabled && typedVin.length === VIN_LENGTH)
  const match = typedVin.length === VIN_LENGTH ? findVehicleByVin(vinLookup.vehicles, typedVin) : null

  useEffect(() => {
    if (!match || appliedVin.current === typedVin) return
    appliedVin.current = typedVin
    onApply(lookupFieldsFromVehicle(match), 'empty')
    setApplied(true)
  }, [match, typedVin, onApply])

  useEffect(() => {
    if (typedVin !== appliedVin.current) setApplied(false)
  }, [typedVin])

  const pick = (vehicleId: string) => {
    const vehicle = customerVehicles.find((candidate) => candidate.id === vehicleId)
    if (!vehicle) return
    const fields = lookupFieldsFromVehicle(vehicle)
    appliedVin.current = fields.vin.replace(/\s+/g, '').toUpperCase()
    onApply(fields, 'all')
    setApplied(true)
  }

  const hasError = owned.isError || vinLookup.isError
  if (disabled || (customerVehicles.length === 0 && !hasError && !applied)) return null
  return (
    <div className="space-y-2 text-sm">
      {customerVehicles.length > 0 ? (
        <div role="group" aria-label={t('lookup.customerVehicles')} className="space-y-1">
          <p className="text-muted-foreground">{t('lookup.customerVehicles')}</p>
          <div className="flex flex-wrap gap-2">
            {customerVehicles.map((vehicle) => (
              <Button
                key={vehicle.id}
                type="button"
                variant="outline"
                className="max-sm:min-h-11"
                onClick={() => pick(vehicle.id)}
              >
                {[`${vehicle.make} ${vehicle.model}`, vehicle.plate, vehicle.year].filter(Boolean).join(' · ')}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {hasError ? (
        <p aria-live="polite" className="text-destructive">{t('lookup.failed')}</p>
      ) : null}
      {applied ? (
        <p role="status" className="text-success">{t('lookup.applied')}</p>
      ) : null}
    </div>
  )
}

/** A stable `onApply` that merges the Akte fields into a form held in state. */
export function useLookupApplier<T extends Record<string, string>>(setForm: Dispatch<SetStateAction<T>>) {
  return useCallback(
    (fields: LookupFields, mode: 'all' | 'empty') => setForm((current) => applyLookupFields(current, fields, mode)),
    [setForm],
  )
}
