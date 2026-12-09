import { useEffect } from 'react'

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

/**
 * Create only: fills the empty or still untouched year from the first registration. A year the user
 * typed is never overwritten.
 */
export function useYearSuggestion(
    firstRegistrationDate: string | null | undefined,
    enabled: boolean,
    field: { isTouched: () => boolean; fill: (year: string) => void },
) {
    const { isTouched, fill } = field
    useEffect(() => {
        const suggestion = yearFromFirstRegistration(firstRegistrationDate)
        if (enabled && suggestion && !isTouched()) fill(suggestion)
    }, [enabled, firstRegistrationDate, isTouched, fill])
}
