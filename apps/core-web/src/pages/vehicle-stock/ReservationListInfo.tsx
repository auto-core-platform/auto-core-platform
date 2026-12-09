import { useTranslation } from 'react-i18next'

import type { VehicleStockRow } from '@/api/vehicle-stock'
import { Badge } from '@/components/ui/badge'
import {
  formatReservationDay,
  isReservationExpired,
  reservedByName,
  reservedCustomerName,
} from './stock-reservation'

/** Who a vehicle is reserved for and until when; an expired reservation is flagged. */
export function ReservationListInfo({ row }: { row: VehicleStockRow }) {
  const { t } = useTranslation('vehicleStock')
  const name = reservedCustomerName(row.reserved_for_customer)
  if (row.stock_status !== 'RESERVED' || !name) return null
  const until = formatReservationDay(row.reserved_until)
  const by = reservedByName(row.reserved_by)
  return (
    <>
      {isReservationExpired(row, new Date()) ? (
        <Badge variant="destructive" data-testid="stock-reservation-expired-badge">
          {t('reservation.expired')}
        </Badge>
      ) : null}
      <span
        className="min-w-0 max-w-full basis-full whitespace-normal break-words text-right text-xs sm:text-left text-muted-foreground"
        data-testid="stock-reservation-info"
      >
        {until ? t('reservation.summaryUntil', { name, date: until }) : name}
        {by ? ` ${t('reservation.by', { name: by })}` : ''}
      </span>
    </>
  )
}
