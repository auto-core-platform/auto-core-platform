import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type { VehicleLoanerBooking, VehicleStockDetail } from '@/api/vehicle-stock'
import { formatDateTime } from '@/lib/format'

export type SaleLoan = {
  onLoan: VehicleLoanerBooking | null
  reservations: VehicleLoanerBooking[]
}

/** The car's open loaner bookings: the one out right now blocks invoicing, reservations only warn (AUT-3982). */
export function selectSaleLoan(vehicle: Pick<VehicleStockDetail, 'loaner_bookings'> | undefined): SaleLoan {
  const bookings = vehicle?.loaner_bookings ?? []
  return {
    onLoan: bookings.find((booking) => booking.status === 'HANDED_OVER') ?? null,
    reservations: bookings.filter((booking) => booking.status === 'RESERVED'),
  }
}

export function loanerCustomerName({ customer }: VehicleLoanerBooking): string {
  return customer.company_name?.trim() || `${customer.first_name} ${customer.last_name}`.trim()
}

export function VehicleSaleLoanNotice({ loan, isDraft }: { loan: SaleLoan; isDraft: boolean }) {
  const { t } = useTranslation('vehicleStock')
  const { onLoan, reservations } = loan
  if (!isDraft || (!onLoan && reservations.length === 0)) return null
  return (
    <Alert data-testid="sale-loan" variant={onLoan ? 'destructive' : 'default'}>
      <AlertTitle as="h2">{t(onLoan ? 'sale.loan.onLoanTitle' : 'sale.loan.reservedTitle')}</AlertTitle>
      <AlertDescription className="break-words">
        {onLoan ? (
          <p>{t('sale.loan.onLoan', { name: loanerCustomerName(onLoan), date: formatDateTime(onLoan.planned_to) })}</p>
        ) : null}
        {reservations.map((booking) => (
          <p key={booking.id}>
            {t('sale.loan.reservation', {
              name: loanerCustomerName(booking),
              from: formatDateTime(booking.planned_from),
              to: formatDateTime(booking.planned_to),
            })}
          </p>
        ))}
        {reservations.length > 0 ? <p>{t('sale.loan.reservationHint')}</p> : null}
      </AlertDescription>
    </Alert>
  )
}
