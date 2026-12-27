import type { components } from '@/api/generated/openapi'
import type { VehicleRegulatoryValues } from '@/components/vehicles/VehicleRegulatorySection'

type CreateVehicleDto = components['schemas']['CreateVehicleDto']

/** The year is typed text: it starts empty, so nothing is pre-filled as a new car. */
export type VehicleFormValues = Omit<
  CreateVehicleDto,
  'customer_id' | 'year' | 'power_kw' | 'vehicle_type' | 'fuel_type' | 'color' | 'national_code'
> & {
  year: string
  power_kw: string
  vehicle_type: string
  fuel_type: string
  color: string
  national_code: string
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
  vehicle_type: '',
  fuel_type: '',
  power_kw: '',
  color: '',
  national_code: '',
  pickerl_annual: false,
}
