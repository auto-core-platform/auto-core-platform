import type { components } from '@/api/generated/openapi'
import type { Customer } from '@/api/types'
import type { VehicleNovaClass, VehicleRegulatoryValues } from '@/components/vehicles/VehicleRegulatorySection'

type CreateVehicleDto = components['schemas']['CreateVehicleDto']

/** The year is typed text: it starts empty, so nothing is pre-filled as a new car. */
export type VehicleFormValues = Omit<CreateVehicleDto, 'customer_id' | 'year'> & { year: string }

/** What a refused create held, so the dialog can open again with every entry. */
export type VehicleCreateDraft = {
  payload: CreateVehicleDto
  /** The owner chosen in the search; the payload only holds its id. */
  customer: Customer | null
  /** The refusal, shown at the field it names. */
  error: unknown
}

export const EMPTY_REGULATORY: VehicleRegulatoryValues = {
  first_registration_date: null,
  co2_wltp_g_km: null,
  co2_nedc_g_km: null,
  typenschein_no: null,
  nova_class: null,
  emission_class: null,
}

export const DEFAULT_VEHICLE: VehicleFormValues = {
  make: '',
  model: '',
  year: '',
  engine_code: '',
  vin: '',
  plate: '',
}

/** Create form values: the defaults, overlaid with the entries of a refused create. */
export function createFormValues(initial?: CreateVehicleDto): VehicleFormValues {
  if (!initial) return DEFAULT_VEHICLE
  return {
    make: initial.make,
    model: initial.model,
    year: String(initial.year),
    engine_code: initial.engine_code ?? '',
    vin: initial.vin ?? '',
    plate: initial.plate ?? '',
    custom_fields: initial.custom_fields,
  }
}

/** Regulatory inputs of a refused create. */
export function regulatoryFromPayload(initial?: CreateVehicleDto): VehicleRegulatoryValues {
  if (!initial) return EMPTY_REGULATORY
  return {
    first_registration_date: initial.first_registration_date ?? null,
    co2_wltp_g_km: initial.co2_wltp_g_km ?? null,
    co2_nedc_g_km: initial.co2_nedc_g_km ?? null,
    typenschein_no: initial.typenschein_no ?? null,
    nova_class: (initial.nova_class as VehicleNovaClass | null | undefined) ?? null,
    emission_class: initial.emission_class ?? null,
  }
}
