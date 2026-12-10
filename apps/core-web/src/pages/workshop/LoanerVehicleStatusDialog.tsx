import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  getLoanerBookingCustomerLabel,
  useDeleteLoanerVehicle,
  useUpdateLoanerVehicle,
  type LoanerBooking,
  type LoanerVehicle,
} from '@/api/loaner-vehicles'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

export type LoanerVehicleStatusMode = 'maintenance' | 'retire' | 'remove'

type Props = {
  vehicle: LoanerVehicle | null
  mode: LoanerVehicleStatusMode
  /** All bookings of the vehicle; open ones are listed as affected. */
  bookings: LoanerBooking[]
  onClose: () => void
}

const OPEN_STATUSES: ReadonlyArray<LoanerBooking['status']> = ['RESERVED', 'HANDED_OVER']

/** Confirms workshop, retire or remove of a loaner vehicle and lists the reservations it affects. */
export function LoanerVehicleStatusDialog({ vehicle, mode, bookings, onClose }: Props) {
  const { t } = useTranslation('workshop')
  const update = useUpdateLoanerVehicle()
  const remove = useDeleteLoanerVehicle()
  const affected = bookings.filter((booking) => OPEN_STATUSES.includes(booking.status))
  const hasHistory = bookings.length > 0
  const blockedRemove = mode === 'remove' && hasHistory
  const pending = update.isPending || remove.isPending

  async function confirm() {
    if (!vehicle) return
    try {
      if (mode === 'remove') {
        await remove.mutateAsync(vehicle.id)
        toast.success(t('loaner.toast.vehicleRemoved'))
      } else if (mode === 'maintenance') {
        await update.mutateAsync({ id: vehicle.id, data: { status: 'MAINTENANCE' } })
        toast.success(t('loaner.toast.vehicleMaintenance'))
      } else {
        await update.mutateAsync({ id: vehicle.id, data: { status: 'RETIRED', active: false } })
        toast.success(t('loaner.toast.vehicleRetired'))
      }
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  const name = vehicle?.displayName ?? ''
  const copy = {
    maintenance: {
      title: t('loaner.manage.maintenanceTitle', { name }),
      hint: t('loaner.manage.maintenanceHint'),
      confirm: t('loaner.manage.confirmMaintenance'),
    },
    retire: {
      title: t('loaner.manage.retireTitle', { name }),
      hint: t('loaner.manage.retireHint'),
      confirm: t('loaner.manage.confirmRetire'),
    },
    remove: {
      title: t('loaner.manage.removeTitle', { name }),
      hint: t('loaner.manage.removeHint'),
      confirm: t('loaner.manage.confirmRemove'),
    },
  }[mode]
  return (
    <Dialog open={Boolean(vehicle)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
        </DialogHeader>
        {mode === 'remove' && !blockedRemove ? null : (
          <p className='text-sm text-muted-foreground'>{blockedRemove ? t('loaner.manage.removeHasHistory') : copy.hint}</p>
        )}
        {mode !== 'remove' ? (
          <div className='space-y-2'>
            <h3 className='text-sm font-medium'>{t('loaner.manage.affectedTitle')}</h3>
            {affected.length === 0 ? (
              <p className='text-sm text-muted-foreground'>{t('loaner.manage.affectedNone')}</p>
            ) : (
              <ul className='space-y-2' aria-label={t('loaner.manage.affectedTitle')}>
                {affected.map((booking) => (
                  <li key={booking.id} className='flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-sm'>
                    <StatusBadge status={booking.status} />
                    <span className='font-medium'>{getLoanerBookingCustomerLabel(booking)}</span>
                    <span className='text-muted-foreground'>
                      {formatDateTime(booking.plannedFrom)} – {formatDateTime(booking.plannedTo)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button
            className='h-11'
            variant={mode === 'remove' ? 'destructive' : 'default'}
            onClick={confirm}
            disabled={pending || blockedRemove}
          >
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
