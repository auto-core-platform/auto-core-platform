import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { normalizeApiError } from '@/api/api-error'
import { useVendorDuplicates, type VendorDuplicateProbe } from '@/api/vendors'

const VENDOR_ACCOUNT_NUMBER_TAKEN_CODE = 'VENDOR_ACCOUNT_NUMBER_TAKEN'
const HINT_DEBOUNCE_MS = 400

/** The same-tenant vendor a refused create names (409 VENDOR_ACCOUNT_NUMBER_TAKEN), or null for any other error. */
export function parseAccountNumberTaken(error: unknown): { id: string } | null {
    const normalized = normalizeApiError(error)
    if (normalized?.code !== VENDOR_ACCOUNT_NUMBER_TAKEN_CODE) return null
    const id = normalized.params.existingVendorId
    return id ? { id } : null
}

/** Link to the vendor that already exists. */
export function ExistingVendorLink({ vendorId, 'data-testid': testId }: { vendorId: string; 'data-testid'?: string }) {
    const { t } = useTranslation('finance')
    return (
        <Link
            to={`/vendors/${vendorId}`}
            className="font-medium underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
            data-testid={testId ?? 'vendor-existing-link'}
        >
            {t('vendors.dialog.openExisting')}
        </Link>
    )
}

function useDebounced(value: string) {
    const [debounced, setDebounced] = useState(value)
    useEffect(() => {
        const timer = window.setTimeout(() => setDebounced(value), HINT_DEBOUNCE_MS)
        return () => window.clearTimeout(timer)
    }, [value])
    return debounced
}

/** Hint in the create dialog and on the vendor page: look-alike vendors, each with reason and link. Saving stays possible. */
export function VendorDuplicateHint({ enabled = true, ...probe }: VendorDuplicateProbe & { enabled?: boolean }) {
    return enabled ? <DuplicateCandidates {...probe} /> : null
}

function DuplicateCandidates({ name = '', email = '', vatId = '', iban = '', excludeId }: VendorDuplicateProbe) {
    const { t } = useTranslation('finance')
    const query = useVendorDuplicates({
        name: useDebounced(name),
        email: useDebounced(email),
        vatId: useDebounced(vatId),
        iban: useDebounced(iban),
        excludeId,
    })
    const candidates = query.data ?? []
    const reasonLabels = {
        name: t('vendors.dialog.duplicateMatchName'),
        similarName: t('vendors.dialog.duplicateMatchSimilarName'),
        email: t('vendors.dialog.duplicateMatchEmail'),
        vatId: t('vendors.dialog.duplicateMatchVatId'),
        iban: t('vendors.dialog.duplicateMatchIban'),
    }
    if (candidates.length === 0) return null
    return (
        <div role="status" className="grid gap-2 rounded-md border border-border bg-muted p-3 text-sm" data-testid="vendor-duplicate-hint">
            {candidates.map((candidate) => (
                <div key={candidate.id} className="flex flex-wrap items-center gap-x-2">
                    <span>
                        {candidate.accountNumber === null
                            ? t('vendors.dialog.duplicateHintNoAccount', { name: candidate.name })
                            : t('vendors.dialog.duplicateHint', { name: candidate.name, accountNumber: candidate.accountNumber })}{' '}
                        {candidate.matchedOn
                            .map((reason) => reasonLabels[reason])
                            .join(', ')}
                    </span>
                    <ExistingVendorLink vendorId={candidate.id} data-testid="vendor-duplicate-link" />
                </div>
            ))}
        </div>
    )
}
