import { useCustomers } from '@/api/customers'
import type { Customer } from '@/api/types'
import { useCommandFirstHit } from '@/components/ui/use-search-hits'
import { CREATE_CUSTOMER_VALUE, useCanCreateCustomer } from './CustomerCreateItem'

type PickerResponse = { data?: unknown; meta?: { total?: number; similar?: boolean } }

function pickerResultOf(response: unknown) {
  if (Array.isArray(response)) return { customers: response as Customer[], total: response.length, similar: false }
  const { data, meta } = (response ?? {}) as PickerResponse
  const customers = Array.isArray(data) ? (data as Customer[]) : []
  return { customers, total: meta?.total ?? customers.length, similar: meta?.similar === true }
}

/** Hits of the customer picker, the name offered for a quick create (none: '') and the keyboard selection. */
export function useCustomerPickerHits(search: string, open: boolean, allowCreate: boolean) {
  const { data, isPlaceholderData } = useCustomers({
    page: 1,
    pageSize: 10,
    search: search || undefined,
    filters: [{ field: 'picker', value: 'true' }],
  }, {
    enabled: open,
  })
  const result = pickerResultOf(data)
  const mayCreate = useCanCreateCustomer(allowCreate)
  const settled = !isPlaceholderData && data !== undefined
  const newName = mayCreate && settled ? search.trim() : ''
  const firstHit = useCommandFirstHit(
    [...result.customers.map((customer) => customer.id), ...(newName ? [CREATE_CUSTOMER_VALUE] : [])],
    !isPlaceholderData,
    result.similar ? search : undefined,
  )
  return { ...result, newName, firstHit }
}
