import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatIsoDateOnly } from '@/lib/format'
import { type PlannedOrderConflict, plannerLinkForDate } from './leave-planned-orders'

/** Warns (never blocks) that the employee has open planned orders in the leave range. */
export function LeavePlannedOrdersHint({ conflicts }: { conflicts: PlannedOrderConflict[] }) {
  const { t } = useTranslation('hr')
  if (conflicts.length === 0) return null

  return (
    <Alert className='border-warning/30 bg-warning/10 text-warning [&>svg]:text-warning' data-testid='leave-planned-orders'>
      <AlertTriangle aria-hidden='true' />
      <AlertTitle>{t('leave.bookingSheet.plannedOrders.title', { name: conflicts[0].mechanicName, count: conflicts.length })}</AlertTitle>
      <AlertDescription>
        <ul className='space-y-1'>
          {conflicts.map((conflict) => (
            <li key={conflict.orderId}>
              <Link
                to={plannerLinkForDate(conflict.date)}
                className='inline-flex min-h-11 items-center font-medium underline'
                aria-label={`${t('leave.bookingSheet.plannedOrders.replan')}: ${conflict.orderNumber}`}
              >
                {t('leave.bookingSheet.plannedOrders.item', {
                  orderNumber: conflict.orderNumber,
                  date: formatIsoDateOnly(conflict.date),
                  time: conflict.time,
                })}
              </Link>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
