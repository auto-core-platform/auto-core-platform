const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/

export const VIN_LENGTH = 17

/** Canonical VIN as the API stores it: no spaces or hyphens, upper case. */
export function normalizeVin(value: string | null | undefined): string {
    return (value ?? '').replace(/[\s-]+/g, '').toUpperCase()
}

export type VinProblem = 'length' | 'charset'

/** Why a VIN is refused: `length` when it is not 17 characters, `charset` when the length is right but a character is not allowed (I, O, Q, symbols). Empty is allowed (VIN is optional). */
export function vinProblem(value: string | null | undefined): VinProblem | null {
    const vin = normalizeVin(value)
    if (vin === '' || VIN_PATTERN.test(vin)) return null
    return vin.length === VIN_LENGTH ? 'charset' : 'length'
}

/** Empty is allowed (VIN is optional); otherwise 17 characters without I, O, Q. */
export function isAcceptableVin(value: string | null | undefined): boolean {
    return vinProblem(value) === null
}
