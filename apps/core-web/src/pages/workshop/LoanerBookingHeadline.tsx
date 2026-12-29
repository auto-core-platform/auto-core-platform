import { useTranslation } from 'react-i18next'
import { getLoanerBookingCustomerLabel, useLoanerBooking, type LoanerBooking } from '@/api/loaner-vehicles'
import { formatDateTime } from '@/lib/format/display'

export type LoanerHeadlineBooking = Pick<LoanerBooking, 'id'> & Partial<LoanerBooking>

/** "Plate · car · customer · until" on top of the hand-over and return dialog; loads the booking if the caller only has its id. */
export function LoanerBookingHeadline({ booking }: { booking: LoanerHeadlineBooking }) {
  // A list row is the whole booking (it has the period end); the work order hands over little more than the id.
  const complete = booking.plannedTo ? (booking as LoanerBooking) : null
  return complete ? <HeadlineText booking={complete} /> : <LoadedHeadline id={booking.id} />
}

function LoadedHeadline({ id }: { id: string }) {
  const { data } = useLoanerBooking(id)
  return data?.plannedTo ? <HeadlineText booking={data} /> : null
}

function HeadlineText({ booking }: { booking: LoanerBooking }) {
  const { t } = useTranslation('workshop')
  const car = booking.loanerVehicle?.vehicle
  const parts = [
    car?.plate,
    car ? `${car.make} ${car.model}` : booking.loanerVehicle?.displayName,
    getLoanerBookingCustomerLabel(booking),
    t('orderHeader.facts.loanerUntil', { date: formatDateTime(booking.plannedTo) }),
  ]
  return (
    <p className='break-words text-base text-muted-foreground md:text-sm' data-testid='loaner-booking-headline'>
      {parts.filter(Boolean).join(' · ')}
    </p>
  )
}
