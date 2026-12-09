import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useCustomerVehicles, useVehicleLookup } from '@/api/vehicle-lookup'
import type { Customer } from '@/api/types'
import {
  applyLookupFields,
  findVehicleByVin,
  lookupFieldsFromVehicle,
  normalizeVin,
  type LookupFields,
  type LookupVehicle,
} from '@/lib/vehicle-lookup'

const VIN_LENGTH = 17

type OnApply = (fields: LookupFields, mode: 'all' | 'empty') => void

/** Takes over the Akte vehicle that matches a complete typed VIN, once per VIN. */
function useVinAutofill(vin: string, enabled: boolean, onApply: OnApply) {
  const [applied, setApplied] = useState(false)
  const appliedVin = useRef<string | null>(null)
  const typedVin = normalizeVin(vin)
  const complete = typedVin.length === VIN_LENGTH
  const lookup = useVehicleLookup(typedVin, enabled && complete)
  const match = complete ? findVehicleByVin(lookup.vehicles, typedVin) : null

  useEffect(() => {
    if (!match || appliedVin.current === typedVin) return
    appliedVin.current = typedVin
    onApply(lookupFieldsFromVehicle(match), 'empty')
    setApplied(true)
  }, [match, typedVin, onApply])

  useEffect(() => {
    if (typedVin !== appliedVin.current) setApplied(false)
    // A cleared or incomplete VIN forgets the last takeover, so typing the same VIN again applies it again.
    if (typedVin.length !== VIN_LENGTH) appliedVin.current = null
  }, [typedVin])

  const markApplied = (fields: LookupFields) => {
    appliedVin.current = normalizeVin(fields.vin)
    setApplied(true)
  }
  return { applied, isError: lookup.isError, markApplied }
}

function CustomerVehicleButtons({ vehicles, onPick }: { vehicles: LookupVehicle[]; onPick: (v: LookupVehicle) => void }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <div role="group" aria-label={t('lookup.customerVehicles')} className="space-y-1">
      <p className="text-muted-foreground">{t('lookup.customerVehicles')}</p>
      <div className="flex flex-wrap gap-2">
        {vehicles.map((vehicle) => (
          <Button key={vehicle.id} type="button" variant="outline" className="max-sm:min-h-11" onClick={() => onPick(vehicle)}>
            {[`${vehicle.make} ${vehicle.model}`, vehicle.plate, vehicle.year].filter(Boolean).join(' · ')}
          </Button>
        ))}
      </div>
    </div>
  )
}

type VehicleLookupProps = {
  /** Owner whose vehicles are offered; none, none offered. */
  customer: Customer | null
  /** The VIN typed into the form; a known VIN fills the empty fields. */
  vin: string
  disabled: boolean
  /** Look up a typed VIN. Off for a stored record, whose empty fields must stay as saved. */
  autofill: boolean
  /** Must be a stable callback (useCallback). `all`: a vehicle was picked. `empty`: a typed VIN matched. */
  onApply: OnApply
}

/** "Fahrzeug wählen oder neu erfassen": offers the customer's vehicles and takes over a typed, known VIN. */
export function VehicleLookup({ customer, vin, disabled, autofill: autofillEnabled, onApply }: VehicleLookupProps) {
  const { t } = useTranslation('vehicleStock')
  const owned = useCustomerVehicles(disabled ? null : (customer?.id ?? null))
  const customerVehicles = owned.vehicles
  const autofill = useVinAutofill(vin, !disabled && autofillEnabled, onApply)

  const pick = (vehicle: LookupVehicle) => {
    const fields = lookupFieldsFromVehicle(vehicle)
    autofill.markApplied(fields)
    onApply(fields, 'all')
  }

  const hasError = owned.isError || autofill.isError
  const hasContent = customerVehicles.length > 0 || hasError || autofill.applied
  if (disabled || !hasContent) return null
  return (
    <div className="space-y-2 text-sm">
      {customerVehicles.length > 0 ? <CustomerVehicleButtons vehicles={customerVehicles} onPick={pick} /> : null}
      {hasError ? <p aria-live="polite" className="text-destructive">{t('lookup.failed')}</p> : null}
      {autofill.applied ? <p role="status" className="text-success">{t('lookup.applied')}</p> : null}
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
