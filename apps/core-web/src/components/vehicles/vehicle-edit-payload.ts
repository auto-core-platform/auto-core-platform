import type { components } from '@/api/generated/openapi'
import type { Customer, Vehicle } from '@/api/types'
import { EMPTY_REGULATORY, type VehicleFormValues } from './vehicle-dialog-values'
import type { VehicleNovaClass, VehicleRegulatoryValues } from './VehicleRegulatorySection'
import { hasEngine, isVehicleType } from './vehicle-technical'
import { normalizeVin } from './vehicle-vin'

type CreateVehicleDto = components['schemas']['CreateVehicleDto']
type UpdateVehicleDto = components['schemas']['UpdateVehicleDto']
/** HSN and TSN are not in the dialog; only the lookup comparison writes them (AUT-4745). */
export type VehicleEditField = Exclude<keyof components['schemas']['VehicleExpectedValuesDto'], 'hsn' | 'tsn' | 'custom_fields'>
export type EditedVehicle = Vehicle & { customer?: Customer | null }

export type VehicleFieldConflict = { field: VehicleEditField; mine: unknown; theirs: unknown }

export function regulatoryFromVehicle(vehicle?: EditedVehicle): VehicleRegulatoryValues {
    if (!vehicle) return EMPTY_REGULATORY
    const firstRegistration =
        typeof vehicle.first_registration_date === 'string' ? vehicle.first_registration_date.slice(0, 10) : null
    return {
        first_registration_date: firstRegistration,
        co2_wltp_g_km: vehicle.co2_wltp_g_km ?? null,
        co2_nedc_g_km: vehicle.co2_nedc_g_km ?? null,
        typenschein_no: vehicle.typenschein_no ?? null,
        nova_class: (vehicle.nova_class as VehicleNovaClass | null) ?? null,
        emission_class: vehicle.emission_class ?? null,
    }
}

export function formValuesFromVehicle(vehicle: Vehicle): VehicleFormValues {
    return {
        make: vehicle.make,
        model: vehicle.model,
        // 0 is "unknown" (AUT-1882): the field opens empty, never with a made-up year.
        year: vehicle.year > 0 ? String(vehicle.year) : '',
        engine_code: vehicle.engine_code || '',
        vin: vehicle.vin || '',
        plate: vehicle.plate || '',
        pickerl_annual: vehicle.pickerl_annual === true,
        vehicle_type: vehicle.vehicle_type || '',
        fuel_type: vehicle.fuel_type || '',
        power_kw: vehicle.power_kw == null ? '' : String(vehicle.power_kw),
        color: vehicle.color || '',
        national_code: vehicle.national_code || '',
    }
}

type TechnicalKey = 'vehicle_type' | 'engine_code' | 'fuel_type' | 'power_kw' | 'color' | 'national_code'

/** The technical fields as the API takes them. A trailer sends no motor data (undefined), so a stored value stays. */
function technicalPayload(data: VehicleFormValues): { [K in TechnicalKey]: CreateVehicleDto[K] } {
    const orNull = (value: string) => value.trim() || null
    const engine = hasEngine(data.vehicle_type)
    const powerKw = data.power_kw.trim() ? Number(data.power_kw) : null
    return {
        vehicle_type: isVehicleType(data.vehicle_type) ? data.vehicle_type : null,
        color: orNull(data.color),
        national_code: orNull(data.national_code),
        engine_code: engine ? data.engine_code : undefined,
        fuel_type: engine ? orNull(data.fuel_type) : undefined,
        power_kw: engine ? powerKw : undefined,
    }
}

export function buildVehiclePayload(
    data: VehicleFormValues,
    regulatory: VehicleRegulatoryValues,
    customer: Customer | null,
): CreateVehicleDto {
    const { year, ...rest } = data
    return {
        ...rest,
        ...technicalPayload(data),
        make: data.make.trim(),
        model: data.model.trim(),
        vin: normalizeVin(data.vin),
        ...regulatory,
        ...(year.trim() ? { year: Number(year) } : {}),
        customer_id: customer?.id || null,
    }
}

/** Custom fields are read-only in an edit. */
const isComparedField = (key: keyof CreateVehicleDto): key is Exclude<keyof CreateVehicleDto, 'custom_fields'> =>
    key !== 'custom_fields'

/** The value as stored, which the server compares against; the owner is read from the loaded customer. */
function storedValue(vehicle: EditedVehicle, field: VehicleEditField): unknown {
    if (field === 'customer_id') return vehicle.customer?.id ?? null
    if (field === 'pickerl_annual') return vehicle.pickerl_annual === true
    return (vehicle as unknown as Record<string, unknown>)[field] ?? null
}

/**
 * AUT-3634: only the fields the user changed compared to the vehicle the form was filled from, each with the value
 * seen then. Null when nothing changed.
 */
export function buildVehicleEdit(payload: CreateVehicleDto, base: EditedVehicle): UpdateVehicleDto | null {
    const before = buildVehiclePayload(formValuesFromVehicle(base), regulatoryFromVehicle(base), base.customer ?? null)
    // Typed without a cast: a dialog field the API cannot check (not in VehicleExpectedValuesDto) fails the type check.
    const changed: VehicleEditField[] = (Object.keys(payload) as (keyof CreateVehicleDto)[])
        .filter(isComparedField)
        // The dialog cannot change an owner the vehicle already has, so it never sends one then.
        .filter((key) => !(key === 'customer_id' && base.customer) && payload[key] !== undefined && payload[key] !== before[key])
    if (changed.length === 0) return null
    return {
        ...Object.fromEntries(changed.map((field) => [field, payload[field]])),
        expected_values: Object.fromEntries(changed.map((field) => [field, storedValue(base, field)])),
    }
}

const comparable = (field: VehicleEditField, value: unknown): unknown =>
    field === 'first_registration_date' && typeof value === 'string' ? value.slice(0, 10) : value

/** The sent fields that somebody else changed to a third value since the form was filled. */
export function findFieldConflicts(edit: UpdateVehicleDto, current: EditedVehicle): VehicleFieldConflict[] {
    const sent = edit as Record<string, unknown>
    return Object.entries(edit.expected_values ?? {}).flatMap(([key, expected]) => {
        const field = key as VehicleEditField
        const theirs = storedValue(current, field)
        const stored = comparable(field, theirs)
        if (stored === comparable(field, expected) || stored === sent[field]) return []
        return [{ field, mine: sent[field], theirs }]
    })
}

/**
 * Moves the base of the conflicting fields to the stored value: saving again then overwrites them knowingly, and
 * typing the stored value sends nothing.
 */
export function rebaseVehicle(base: EditedVehicle, current: EditedVehicle, conflicts: VehicleFieldConflict[]): EditedVehicle {
    const patch = Object.fromEntries(
        conflicts.map(({ field, theirs }) =>
            field === 'customer_id' ? ['customer', current.customer ?? null] : [field, theirs],
        ),
    )
    return { ...base, ...patch }
}
