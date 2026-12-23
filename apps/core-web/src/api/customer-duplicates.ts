import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'

export type CustomerDuplicate = components['schemas']['CustomerDuplicateDto']

/** Existing customers with the same phone number (any spelling) or UID; empty without either value. */
export async function findCustomerDuplicates(probe: { phone?: string; vatId?: string }): Promise<CustomerDuplicate[]> {
    const search = new URLSearchParams()
    if (probe.phone) search.set('phone', probe.phone)
    if (probe.vatId) search.set('vat_id', probe.vatId)
    if (search.size === 0) return []
    const response = await fetchWithAuth(`/api/customers/duplicate-check?${search}`)
    if (!response.ok) return []
    const body = (await response.json()) as components['schemas']['CustomerDuplicateCheckResponseDto']
    return body.data ?? []
}
