import type { LocationType, StorageLocation } from '@/api/locations'

/** Mirrors the backend hierarchy rules (location-hierarchy.helpers.ts): which parent types a location type accepts. */
const ALLOWED_PARENT_TYPES: Readonly<Record<LocationType, readonly LocationType[]>> = {
    warehouse: [],
    aisle: ['warehouse'],
    shelf: ['aisle', 'warehouse'],
    bin: ['shelf', 'aisle', 'warehouse'],
    customer_storage: ['warehouse'],
    staging_tote: ['warehouse'],
}

export const allowedParentTypes = (type: LocationType): readonly LocationType[] => ALLOWED_PARENT_TYPES[type]

export const parentRequired = (type: LocationType): boolean => ALLOWED_PARENT_TYPES[type].length > 0

/** Active locations a new location of `type` may sit under. */
export function selectableParents(type: LocationType, locations: StorageLocation[]): StorageLocation[] {
    const allowed = ALLOWED_PARENT_TYPES[type]
    return locations.filter(loc => allowed.includes(loc.type) && loc.is_active !== false)
}
