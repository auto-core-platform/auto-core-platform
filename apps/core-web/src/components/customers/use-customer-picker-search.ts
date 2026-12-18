import { useEffect, useState } from 'react'

import { useCustomers } from '@/api/customers'

const SEARCH_DEBOUNCE_MS = 300
const PICKER_PAGE_SIZE = 10

/** Debounced server-side customer search for a picker popover; only queries while the popover is open. */
export function useCustomerPickerSearch(open: boolean, excludeId?: string) {
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    const timeout = setTimeout(() => setSearch(input.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timeout)
  }, [input])

  const { data, isLoading, isPlaceholderData } = useCustomers(
    { page: 1, pageSize: PICKER_PAGE_SIZE, search: search || undefined, filters: [] },
    { enabled: open },
  )
  const customers = (data?.data ?? []).filter((customer) => customer.id !== excludeId)
  // The list belongs to the typed term (no pending debounce, no previous list shown as placeholder).
  const settled = input.trim() === search && !isPlaceholderData
  return { input, setInput, customers, isLoading, settled }
}
