import { VEHICLE_YEAR_MIN } from './vehicle-year'

const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/

export const VIN_LENGTH = 17

/** Canonical VIN as the API stores it: no spaces or hyphens, upper case. */
export function normalizeVin(value: string | null | undefined): string {
    return (value ?? '').replace(/[\s-]+/g, '').toUpperCase()
}

/** Vehicles built before this year often have a shorter chassis number (AUT-3647); mirrors the API rule. */
const SHORT_VIN_BEFORE_YEAR = 1981
const SHORT_VIN_MIN_LENGTH = 5
const SHORT_VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{5,17}$/

/** The build year as typed in a form or as stored; empty or 0 is unknown. */
type BuildYear = number | string | null | undefined

const allowsShortVin = (year: BuildYear): boolean => Number(year) >= VEHICLE_YEAR_MIN && Number(year) < SHORT_VIN_BEFORE_YEAR

export type VinProblem = 'length' | 'charset'
type VinMessageKey = 'dialog.vinLength' | 'dialog.vinLengthShort' | 'dialog.vinCharset'

/** Why a VIN is refused: `length` when the length is wrong for the build year, `charset` when the length is right but a character is not allowed (I, O, Q, symbols). Empty is allowed (VIN is optional). */
export function vinProblem(value: string | null | undefined, year?: BuildYear): VinProblem | null {
    const vin = normalizeVin(value)
    const short = allowsShortVin(year)
    if (vin === '' || VIN_PATTERN.test(vin) || (short && SHORT_VIN_PATTERN.test(vin))) return null
    const minLength = short ? SHORT_VIN_MIN_LENGTH : VIN_LENGTH
    return vin.length >= minLength && vin.length <= VIN_LENGTH ? 'charset' : 'length'
}

/** An accepted chassis number shorter than 17 characters, which the user should check against the papers. */
export function isShortVin(value: string | null | undefined, year: BuildYear): boolean {
    const vin = normalizeVin(value)
    return vin.length < VIN_LENGTH && allowsShortVin(year) && SHORT_VIN_PATTERN.test(vin)
}

/** The message of a refused VIN; which lengths it names depends on the build year. */
export function vinMessageKey(problem: VinProblem, year?: BuildYear): VinMessageKey {
    if (problem === 'charset') return 'dialog.vinCharset'
    return allowsShortVin(year) ? 'dialog.vinLengthShort' : 'dialog.vinLength'
}

/** react-hook-form rule of the VIN field: true, or the message of the problem. An unchanged stored VIN passes. */
export function validateVin(value: string | null | undefined, stored: string | null | undefined, t: (key: `vehicles:${VinMessageKey}`) => string, year?: BuildYear): true | string {
    const problem = normalizeVin(value) === normalizeVin(stored) ? null : vinProblem(value, year)
    return problem ? t(`vehicles:${vinMessageKey(problem, year)}`) : true
}

/** Empty is allowed (VIN is optional); otherwise 17 characters without I, O, Q. */
export function isAcceptableVin(value: string | null | undefined): boolean {
    return vinProblem(value) === null
}
