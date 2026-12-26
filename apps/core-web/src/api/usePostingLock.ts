import { useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type PostingLockScope = { billId?: string; legalEntityId?: string }

const POSTING_LOCK = 'purchase-posting-lock'
export const postingLockKeys = {
    all: [POSTING_LOCK] as const,
    scope: (billId: string, legalEntityId: string) => [POSTING_LOCK, billId, legalEntityId] as const,
}

/**
 * AUT-4613: last locked day for the posting date of a supplier bill or credit; null when nothing is locked and
 * undefined while it is not known. The lock can move at any time, so every opening of a form reads it again.
 */
export function usePostingLock({ billId, legalEntityId }: PostingLockScope): string | null | undefined {
    const { data, isError, isFetchedAfterMount } = useQuery({
        staleTime: 0,
        queryKey: postingLockKeys.scope(billId ?? '', legalEntityId ?? ''),
        queryFn: async () => {
            const search = new URLSearchParams()
            if (billId) search.set('billId', billId)
            if (legalEntityId) search.set('legalEntityId', legalEntityId)
            const res = await fetchWithAuth(`/api/purchase-invoices/posting-lock?${search}`)
            if (!res.ok) await throwHttpError(res)
            return res.json() as Promise<components['schemas']['PurchasePostingLockResponseDto']>
        },
    })
    // A cached answer from before this opening, or from before a failed request, may be outdated.
    return isFetchedAfterMount && !isError ? data?.lockDay : undefined
}
