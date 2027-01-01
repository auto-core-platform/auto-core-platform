import { useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

/** Days closed for this person, and the month in closing (AUT-4901); all as `yyyy-MM-dd`. */
export type BookingLock = components['schemas']['BookingLockResponseDto']
export type PostingLockScope = { billId?: string; legalEntityId?: string }

const POSTING_LOCK = 'purchase-posting-lock'
export const postingLockKeys = {
    all: [POSTING_LOCK] as const,
    scope: (billId: string, legalEntityId: string) => [POSTING_LOCK, billId, legalEntityId] as const,
    booking: (scope: BookingLockScope) => [POSTING_LOCK, 'booking', scope.invoiceId ?? '', scope.vehiclePurchaseId ?? ''] as const,
}

/** Undefined while it is not known. The lock can move at any time, so every opening of a form reads it again. */
function useLockQuery(queryKey: readonly unknown[], path: string, params: Record<string, string | undefined>, enabled: boolean) {
    const { data, isError, isFetchedAfterMount } = useQuery({
        staleTime: 0,
        enabled,
        queryKey,
        queryFn: async () => {
            const search = new URLSearchParams()
            for (const [name, value] of Object.entries(params)) if (value) search.set(name, value)
            const res = await fetchWithAuth(`${path}?${search}`)
            if (!res.ok) await throwHttpError(res)
            return res.json() as Promise<BookingLock>
        },
    })
    // A cached answer from before this opening, or from before a failed request, may be outdated.
    return isFetchedAfterMount && !isError ? data : undefined
}

/** AUT-4613: closed days for the posting date of a supplier bill or credit, or for a payment of the bill. */
export function usePostingLock({ billId, legalEntityId }: PostingLockScope, enabled = true): BookingLock | undefined {
    return useLockQuery(
        postingLockKeys.scope(billId ?? '', legalEntityId ?? ''),
        '/api/purchase-invoices/posting-lock',
        { billId, legalEntityId },
        enabled,
    )
}

/** The document the booking belongs to; without one the company of the active site applies. */
export type BookingLockScope = { invoiceId?: string; vehiclePurchaseId?: string }

/** AUT-4901: closed days for a payment, reversal or credit note. `enabled`: false while its dialog is closed. */
export function useBookingLock(scope: BookingLockScope = {}, enabled = true): BookingLock | undefined {
    return useLockQuery(postingLockKeys.booking(scope), '/api/finance/booking-lock', scope, enabled)
}
