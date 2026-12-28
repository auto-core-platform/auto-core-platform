import type { VendorHistoryEntry } from '@/api/types'

const WARNING_DAYS = 30

/** The newest IBAN set or changed in the last 30 days, if any. The history comes newest first. */
export function recentIbanChange(history: VendorHistoryEntry[], now: number = Date.now()) {
    const since = now - WARNING_DAYS * 24 * 60 * 60 * 1000
    for (const entry of history) {
        if (new Date(entry.occurredAt).getTime() < since) continue
        const iban = entry.changes.find((change) => change.field === 'iban' && change.newValue !== null)
        if (iban) {
            return { occurredAt: entry.occurredAt, actor: entry.actorName ?? entry.actorEmail, added: iban.oldValue === null }
        }
    }
    return undefined
}
