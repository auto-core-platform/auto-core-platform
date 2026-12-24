import { useRef, useState } from 'react'
import { findCustomerDuplicates, type CustomerDuplicate } from '@/api/customer-duplicates'
import type { Customer } from '@/api/types'

export type CustomerDuplicateWarningState<Mode> = {
    hits: CustomerDuplicate[]
    /** The values the hits belong to: the warning is stale once they are edited. */
    phone: string
    vatId: string
    /** The create button that was pressed, so "create anyway" does the same. */
    mode: Mode
}

export const duplicateProbe = (values: Partial<Customer>) => ({
    phone: values.phone?.trim() ?? '',
    vatId: values.vat_id?.trim() ?? '',
})

/** Stops a create while the phone number or UID already belongs to a customer (AUT-2822). */
export function useCustomerDuplicateGuard<Mode>() {
    const [warning, setWarning] = useState<CustomerDuplicateWarningState<Mode> | null>(null)
    const generation = useRef(0)

    const clear = () => {
        generation.current += 1
        setWarning(null)
    }

    /** False when the create must not be sent: hits were found, or the dialog was closed meanwhile. */
    const mayCreate = async (payload: Partial<Customer>, mode: Mode) => {
        clear()
        const started = generation.current
        const probe = duplicateProbe(payload)
        // The hint is advisory: a failed lookup must not stop the create.
        const hits = await findCustomerDuplicates(probe).catch(() => [])
        if (generation.current !== started) return false
        if (hits.length === 0) return true
        setWarning({ hits, mode, ...probe })
        return false
    }

    return { warning, mayCreate, clear }
}
