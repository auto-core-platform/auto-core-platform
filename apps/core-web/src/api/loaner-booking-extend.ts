import { useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { invalidateLoanerBooking, LOANER_BOOKINGS_API, type LoanerBooking } from './loaner-vehicles'

type ExtendLoanerBookingPayload = { plannedTo: string; confirmLongPeriod?: boolean }

/** Moves the return date of a reserved or handed-over booking; start, customer and vehicle stay. */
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
    onSuccess: (booking) => invalidateLoanerBooking(queryClient, booking),
  })
}
