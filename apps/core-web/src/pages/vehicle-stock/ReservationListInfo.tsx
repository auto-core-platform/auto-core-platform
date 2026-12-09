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
      <span className="text-xs text-muted-foreground" data-testid="stock-reservation-info">
        {until ? t('reservation.summaryUntil', { name, date: until }) : name}
        {by ? ` ${t('reservation.by', { name: by })}` : ''}
      </span>
      {isReservationExpired(row, new Date()) ? (
        <Badge variant="destructive" data-testid="stock-reservation-expired-badge">
          {t('reservation.expired')}
        </Badge>
      ) : null}
    </>
  )
}
