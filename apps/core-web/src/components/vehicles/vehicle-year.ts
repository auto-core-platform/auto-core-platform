export const VEHICLE_YEAR_MIN = 1900

/** Newest accepted build year, kept in step with the API (current year + 1). */
export function maxVehicleYear(now: Date = new Date()): number {
    return now.getFullYear() + 1
}

/** The build year suggested by a first-registration date (YYYY-MM-DD), or null when it has no usable year. */
export function yearFromFirstRegistration(date: string | null | undefined, now: Date = new Date()): string | null {
    const match = /^(\d{4})-\d{2}-\d{2}/.exec(date ?? '')
    if (!match) return null
    const year = Number(match[1])
    return year >= VEHICLE_YEAR_MIN && year <= maxVehicleYear(now) ? String(year) : null
}

/** Null when the entered year is acceptable, otherwise which bound it breaks. */
export function vehicleYearProblem(value: string | number, now: Date = new Date()): 'required' | 'range' | null {
    if (String(value).trim() === '') return 'required'
    const year = Number(value)
    return Number.isInteger(year) && year >= VEHICLE_YEAR_MIN && year <= maxVehicleYear(now) ? null : 'range'
}

/** Form validation: true when the year is acceptable, otherwise the matching message. */
export function vehicleYearMessage(
    value: string | number,
    messages: { required: string; range: string },
    now: Date = new Date(),
): true | string {
    const problem = vehicleYearProblem(value, now)
    return problem === null || messages[problem]
}

/** A vehicle without a known year may be saved without one (AUT-2836); a known year cannot be blanked. */
export function isVehicleYearRequired(vehicle: { year: number } | undefined): boolean {
    return vehicle !== undefined && vehicle.year > 0
}

/** Form validation for a year that may stay empty unless required. */
export function optionalVehicleYearMessage(
    value: string,
    required: boolean,
    messages: { required: string; range: string },
): true | string {
    return !required && value.trim() === '' ? true : vehicleYearMessage(value, messages)
}
