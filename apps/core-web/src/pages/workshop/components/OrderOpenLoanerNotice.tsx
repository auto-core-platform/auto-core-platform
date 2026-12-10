import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { workshopKeys } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatDateShort } from '@/lib/format'
import { LoanerReturnDialog } from '../LoanerReturnDialog'

/** Closing phases of an order in which a loaner still out should block the hand-back of the car. */
export function hasOpenLoanerAtClosing(order: Pick<WorkshopOrder, 'status' | 'loanerBooking'>): boolean {
  const loaner = order.loanerBooking
  if (!loaner) return false
  const loanerOpen = loaner.status === 'RESERVED' || loaner.status === 'HANDED_OVER'
  return loanerOpen && (order.status === 'COMPLETED' || order.status === 'INVOICED')
}

/** Warning for a finished or invoiced order whose loaner is not back yet, with the return dialog in place. */
export function OrderOpenLoanerNotice({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const queryClient = useQueryClient()
  const [returnOpen, setReturnOpen] = useState(false)
  const loaner = order.loanerBooking
  if (!loaner || !hasOpenLoanerAtClosing(order)) return null
  const canReturn = loaner.status === 'HANDED_OVER' && can(access, 'loaner.booking.return')

  function closeDialog() {
    setReturnOpen(false)
    void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(order.id) })
  }

  return (
    <Alert data-testid='order-open-loaner-notice' className='flex flex-wrap items-center justify-between gap-3'>
      <div className='flex min-w-0 items-start gap-2'>
        <TriangleAlert className='mt-0.5 h-4 w-4 shrink-0 text-foreground' aria-hidden />
        <div className='min-w-0'>
          <p className='font-medium'>{t('orderHeader.loanerOpenTitle')}</p>
          <p className='text-muted-foreground'>
            {t('orderHeader.loanerOpenBody', {
              label: loaner.vehiclePlate ?? loaner.displayName,
              date: formatDateShort(loaner.plannedTo),
            })}
          </p>
        </div>
      </div>
      {canReturn ? (
        <Button
          type='button'
          className='min-h-11'
          data-action-id={ENTITY_ACTION_IDS.loanerBookingReturn}
          onClick={() => setReturnOpen(true)}
        >
          {t('orderHeader.loanerOpenReturn')}
        </Button>
      ) : null}
      <LoanerReturnDialog booking={returnOpen ? { id: loaner.id } : null} onClose={closeDialog} />
    </Alert>
  )
}
