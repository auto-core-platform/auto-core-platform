import type { components } from '@/api/generated/openapi'

export type VehicleType = NonNullable<components['schemas']['CreateVehicleDto']['vehicle_type']>

export const VEHICLE_KIND_TYPES = ['CAR', 'LIGHT_TRUCK', 'MOTORCYCLE', 'TRAILER'] as const satisfies readonly VehicleType[]
export const FUEL_TYPES = ['PETROL', 'DIESEL', 'ELECTRIC', 'HYBRID', 'PHEV', 'HYDROGEN', 'LPG'] as const

export const POWER_KW_MAX = 2000
export const COLOR_MAX_LENGTH = 50
export const NATIONAL_CODE_MAX_LENGTH = 16

export const isVehicleType = (value: unknown): value is VehicleType => (VEHICLE_KIND_TYPES as readonly unknown[]).includes(value)
export const isFuelType = (value: unknown): value is (typeof FUEL_TYPES)[number] => (FUEL_TYPES as readonly unknown[]).includes(value)

/** A trailer has no engine, so no motor fields and no drive badge. */
export const hasEngine = (vehicleType: string | null | undefined) => vehicleType !== 'TRAILER'

const ELECTRIC_CODES = ['ELECTRIC', 'ELEKTRO', 'BEV', 'BATTERY ELECTRIC']

export type Powertrain = 'electric' | 'hybrid'

/** Stored fuel types are free text (identity lookups, imports), so German and short codes count too. */
export function powertrainOf(fuelType: string | null | undefined): Powertrain | null {
  const code = fuelType?.trim().toUpperCase() ?? ''
  if (ELECTRIC_CODES.includes(code)) return 'electric'
  return code.includes('HYBRID') || code === 'PHEV' ? 'hybrid' : null
}

export const isPowerKwInput = (value: string) => value.trim() === '' || (/^\d+$/.test(value.trim()) && Number(value) <= POWER_KW_MAX)
