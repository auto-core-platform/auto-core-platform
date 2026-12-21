/** Skonto offer of a bill for one payment date (AUT-2765). Rounding follows the backend check (half up to cents). */
export type SkontoTerms = {
    total: number
    skontoPercent: number | null
    /** ISO day (yyyy-MM-dd): last day with Skonto. */
    skontoDeadline: string | null
    /** Skonto already booked by active payments: the offer is gone. */
    discountUsed?: number
}

export type SkontoState =
    | { kind: 'offer'; percent: number; deadline: string; discount: number; pay: number }
    | { kind: 'used'; percent: number; deadline: string }
    | { kind: 'expired'; percent: number; deadline: string }

const toCents = (value: number) => Math.round(value * 100)

/** Skonto of the whole bill: total x percent, rounded half up to cents. */
export function skontoAmount(total: number, percent: number): number {
    return Math.round((toCents(total) * percent) / 100) / 100
}

/**
 * What the dialog offers for this payment date and open amount: Skonto plus the rest to pay, nothing after the
 * deadline or once Skonto is used, nothing when the bill has no Skonto terms.
 */
export function skontoState(paidAt: string, openAmount: number, terms: SkontoTerms): SkontoState | null {
    const { skontoPercent: percent, skontoDeadline: deadline } = terms
    if (percent == null || percent <= 0 || !deadline) return null
    if ((terms.discountUsed ?? 0) > 0) return { kind: 'used', percent, deadline }
    if (paidAt > deadline) return { kind: 'expired', percent, deadline }
    const discount = skontoAmount(terms.total, percent)
    const pay = (toCents(openAmount) - toCents(discount)) / 100
    if (discount <= 0 || pay <= 0) return null
    return { kind: 'offer', percent, deadline, discount, pay }
}
