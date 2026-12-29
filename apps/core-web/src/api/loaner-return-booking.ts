import { useQuery } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { LOANER_BOOKINGS_API, type LoanerBooking } from './loaner-vehicles'

/** Under the `loaner` root, so every booking change re-reads it. */
export const loanerReturnBookingKeys = {
  detail: (id: string) => ['loaner', 'booking', id, 'return'] as const,
}

/**
 * Fresh read of one booking for the return form. Its own cache entry, dropped on close: the form takes its start
 * values once, so a copy cached before the hand-over must not reach it.
 */
export function useLoanerReturnBooking(id: string) {
  return useQuery<LoanerBooking>({
    queryKey: loanerReturnBookingKeys.detail(id),
    enabled: Boolean(id),
    gcTime: 0,
    retry: false,
    // Late data must not arrive just because the user switched tabs while filling in the form.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: () => fetchJsonWithAuth(`${LOANER_BOOKINGS_API}/${id}`, 'Failed to fetch loaner booking'),
  })
}
