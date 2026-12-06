const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/

export const VIN_LENGTH = 17

/** Canonical VIN as the API stores it: no spaces or hyphens, upper case. */
export function normalizeVin(value: string | null | undefined): string {
    return (value ?? '').replace(/[\s-]+/g, '').toUpperCase()
}

/** Empty is allowed (VIN is optional); otherwise 17 characters without I, O, Q. */
export function isAcceptableVin(value: string | null | undefined): boolean {
    const vin = normalizeVin(value)
    return vin === '' || VIN_PATTERN.test(vin)
}
