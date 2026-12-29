import { useMutation, useQueryClient } from '@tanstack/react-query'

import { fetchJsonWithAuth } from './api-error'
import { invalidateLoanerBooking, LOANER_BOOKINGS_API, type LoanerBooking } from './loaner-vehicles'

/** Records that the customer of a loan was reached; the server stamps time and person. */
export function useRecordLoanerContact() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'booking', 'contact'],
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      fetchJsonWithAuth<LoanerBooking>(`${LOANER_BOOKINGS_API}/${id}/contact`, 'Failed to record contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      }),
    onSuccess: (booking) => invalidateLoanerBooking(queryClient, booking),
  })
}
