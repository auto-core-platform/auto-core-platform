import { useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { LOANER_BOOKINGS_API, loanerKeys, type LoanerBooking } from './loaner-vehicles'
import { workshopKeys } from './workshop'

export type UpdateLoanerBookingPayload = {
  plannedFrom?: string
  plannedTo?: string
  /** `null` unlinks the order. */
  workshopOrderId?: string | null
  customerId?: string
  /** `null` clears the note. */
  notes?: string | null
}

/** Changes a reserved booking (period, order, customer, note). */
export function useUpdateLoanerBooking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'update-booking'],
    mutationFn: async ({ id, data }: { id: string; data: UpdateLoanerBookingPayload }) => {
      return fetchJsonWithAuth<LoanerBooking>(`${LOANER_BOOKINGS_API}/${id}`, 'Failed to update loaner booking', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
    },
    onSuccess: (booking) => {
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      queryClient.invalidateQueries({ queryKey: loanerKeys.booking(booking.id) })
      queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}
