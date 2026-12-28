import type { VendorBankChange } from '@/api/types'

const WARNING_DAYS = 30

/** The newest IBAN entry of the last 30 days, if any. The history comes newest first. */
export function recentIbanChange(history: VendorBankChange[], now: number = Date.now()): VendorBankChange | undefined {
    const since = now - WARNING_DAYS * 24 * 60 * 60 * 1000
    return history.find(
        (change) => change.field === 'iban' && change.newValue !== null && new Date(change.occurredAt).getTime() >= since,
    )
}
