import { useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type PostingLockScope = { billId?: string; legalEntityId?: string }

const POSTING_LOCK = 'purchase-posting-lock'
export const postingLockKeys = {
    scope: (billId: string, legalEntityId: string) => [POSTING_LOCK, billId, legalEntityId] as const,
}

/** AUT-4613: last locked day for the posting date of a supplier bill or credit; null when nothing is locked. */
export function usePostingLock({ billId, legalEntityId }: PostingLockScope) {
    const { data } = useQuery({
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
    return data?.lockDay ?? null
}
