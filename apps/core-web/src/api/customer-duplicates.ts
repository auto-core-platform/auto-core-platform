import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'

export type CustomerDuplicate = components['schemas']['CustomerDuplicateDto']

/** Existing customers with the same phone number (any spelling) or UID; empty without either value. */
export async function findCustomerDuplicates(probe: { phone?: string; vatId?: string }): Promise<CustomerDuplicate[]> {
    const search = new URLSearchParams()
    if (probe.phone) search.set('phone', probe.phone)
    if (probe.vatId) search.set('vat_id', probe.vatId)
    if (search.size === 0) return []
    return fetchDuplicates(search)
}

/** Customers that already use this e-mail address; `excludeId` leaves out the edited one. */
export async function findCustomersByEmail(email: string, excludeId?: string): Promise<CustomerDuplicate[]> {
    const search = new URLSearchParams({ email })
    if (excludeId) search.set('exclude_id', excludeId)
    return fetchDuplicates(search)
}

async function fetchDuplicates(search: URLSearchParams): Promise<CustomerDuplicate[]> {
    const response = await fetchWithAuth(`/api/customers/duplicate-check?${search}`)
    if (!response.ok) return []
    const body = (await response.json()) as components['schemas']['CustomerDuplicateCheckResponseDto']
    return body.data ?? []
}
