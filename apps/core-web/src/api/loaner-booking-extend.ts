import { useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { LOANER_BOOKINGS_API, loanerKeys, type LoanerBooking } from './loaner-vehicles'

type ExtendLoanerBookingPayload = { plannedTo: string }

/** Moves the return date of a handed-over booking; the server keeps start, customer and vehicle. */
export function useExtendLoanerBooking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'extend-booking'],
    mutationFn: async ({ id, data }: { id: string; data: ExtendLoanerBookingPayload }) => {
      return fetchJsonWithAuth<LoanerBooking>(
        `${LOANER_BOOKINGS_API}/${id}`,
        'Failed to extend loaner booking',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
      )
    },
    onSuccess: (booking) => {
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      queryClient.invalidateQueries({ queryKey: loanerKeys.booking(booking.id) })
    },
  })
}
