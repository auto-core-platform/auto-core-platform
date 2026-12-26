import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatIsoDateOnly } from '@/lib/format'
import type { PlannedOrderConflict } from './leave-planned-orders'
import type { LeavePlannedOrdersState } from './useLeavePlannedOrders'

function PlannedOrderItem({ conflict, link }: { conflict: PlannedOrderConflict; link: string | null }) {
  const { t } = useTranslation('hr')
  const parts = [
    t('leave.bookingSheet.plannedOrders.item', {
      orderNumber: conflict.orderNumber,
      date: formatIsoDateOnly(conflict.date),
      time: conflict.time,
    }),
    conflict.endDate ? t('leave.bookingSheet.plannedOrders.until', { date: formatIsoDateOnly(conflict.endDate) }) : null,
    conflict.otherSiteName,
  ]
  return (
    <li className='flex flex-wrap items-center gap-x-3'>
      <span>{parts.filter(Boolean).join(' · ')}</span>
      {link ? (
        <Link to={link} className='inline-flex min-h-11 items-center font-medium underline'>
          {t('leave.bookingSheet.plannedOrders.replan')}
        </Link>
      ) : null}
    </li>
  )
}

/** Warns (never blocks) that the employee has open planned orders in the leave range. */
export function LeavePlannedOrdersHint({ name, state }: { name: string; state: LeavePlannedOrdersState }) {
  const { t } = useTranslation('hr')
  const { conflicts, isError, plannerLink } = state
  if (isError) {
    return (
      <p className='text-sm text-muted-foreground' data-testid='leave-planned-orders-error'>
        {t('leave.bookingSheet.plannedOrders.unavailable')}
      </p>
    )
  }
  if (conflicts.length === 0) return null

  return (
    <Alert data-testid='leave-planned-orders'>
      <AlertTriangle aria-hidden='true' />
      <AlertTitle>{t('leave.bookingSheet.plannedOrders.title', { name, count: conflicts.length })}</AlertTitle>
      <AlertDescription>
        <ul className='space-y-1'>
          {conflicts.map((conflict) => (
            <PlannedOrderItem key={conflict.orderId} conflict={conflict} link={plannerLink(conflict)} />
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
