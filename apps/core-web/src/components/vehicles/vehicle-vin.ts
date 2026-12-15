const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/

export const VIN_LENGTH = 17

/** Canonical VIN as the API stores it: no spaces or hyphens, upper case. */
export function normalizeVin(value: string | null | undefined): string {
    return (value ?? '').replace(/[\s-]+/g, '').toUpperCase()
}

export type VinProblem = 'length' | 'charset'
type VinMessageKey = 'vehicles:dialog.vinLength' | 'vehicles:dialog.vinCharset'

/** Why a VIN is refused: `length` when it is not 17 characters, `charset` when the length is right but a character is not allowed (I, O, Q, symbols). Empty is allowed (VIN is optional). */
export function vinProblem(value: string | null | undefined): VinProblem | null {
    const vin = normalizeVin(value)
    if (vin === '' || VIN_PATTERN.test(vin)) return null
    return vin.length === VIN_LENGTH ? 'charset' : 'length'
}

/** react-hook-form rule of the VIN field: true, or the message of the problem. An unchanged stored VIN passes. */
export function validateVin(value: string | null | undefined, stored: string | null | undefined, t: (key: VinMessageKey) => string): true | string {
    const problem = normalizeVin(value) === normalizeVin(stored) ? null : vinProblem(value)
    if (!problem) return true
    return t(problem === 'charset' ? 'vehicles:dialog.vinCharset' : 'vehicles:dialog.vinLength')
}

/** Empty is allowed (VIN is optional); otherwise 17 characters without I, O, Q. */
export function isAcceptableVin(value: string | null | undefined): boolean {
    return vinProblem(value) === null
}
