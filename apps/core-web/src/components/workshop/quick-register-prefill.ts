import type { RegisterIntakePayload } from '../../api/types'

const VIN_PATTERN = /^(?=.*\d)[A-HJ-NPR-Z0-9]{17}$/i
const PLATE_PATTERN = /^(?=.*\d)[A-ZÄÖÜ]{1,3}[ -]?\d{1,5}[ -]?[A-ZÄÖÜ]{0,3}$/i
const NAME_PATTERN = /^[\p{L}][\p{L} '-]*$/u

/** Maps a search term to the matching quick-register field: VIN, plate, otherwise last name. */
export function prefillFromSearch(term: string | undefined): Partial<RegisterIntakePayload> {
    const value = term?.trim() ?? ''
    if (VIN_PATTERN.test(value)) return { vin: value.toUpperCase() }
    if (PLATE_PATTERN.test(value)) return { plate: value.toUpperCase() }
    if (NAME_PATTERN.test(value)) return { lastName: value }
    return {}
}

export function registerDefaults(term: string | undefined): Partial<RegisterIntakePayload> {
    return { vin: '', year: new Date().getFullYear(), ...prefillFromSearch(term) }
}
