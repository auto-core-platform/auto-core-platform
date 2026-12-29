import { useTranslation } from 'react-i18next'

import { getLoanerBookingCustomerLabel, type LoanerVehicle } from '@/api/loaner-vehicles'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { LoanerBookingPeriodFields } from './LoanerBookingPeriodFields'
import { LoanerPickerlNotice } from './LoanerPickerlNotice'
import { LoanerBookingRateField } from './LoanerBookingRateField'
import { LoanerBookingVehicleStatus } from './LoanerBookingVehicleStatus'
import { LoanerBookingOrderField } from './LoanerBookingOrderField'
import { LoanerOverlapAlert } from './loaner-overlap-conflict'
import type { LoanerPeriodIssue } from './loaner-datetime'
import { useLoanerBookingForm, type LoanerBookingFormTarget } from './use-loaner-booking-form'
import { Textarea } from '@/components/ui/textarea'

export type { LoanerBookingFormTarget }

const NO_FLEET: LoanerVehicle[] = []

/** The booking dialog: the same fields to create a booking and to change a reserved one. */
export function LoanerBookingFormDialog({
  target,
  fleet = NO_FLEET,
  onClose,
}: {
  target: LoanerBookingFormTarget | null
  fleet?: LoanerVehicle[]
  onClose: () => void
}) {
  return target ? <LoanerBookingFormContent target={target} fleet={fleet} onClose={onClose} /> : null
}

function submitLabelKey(editing: boolean, issue: LoanerPeriodIssue | null) {
  if (editing) return issue === 'tooLong' ? 'loaner.saveAnyway' : 'actions.save'
  return issue ? 'loaner.createBookingAnyway' : 'loaner.createBooking'
}

function LoanerBookingFormContent({
  target,
  fleet,
  onClose,
}: {
  target: LoanerBookingFormTarget
  fleet: LoanerVehicle[]
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const form = useLoanerBookingForm(target, onClose, fleet)
  const { editing } = form

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto'>
        <DialogHeader>
          <DialogTitle>{editing ? t('loaner.editBookingTitle') : t('loaner.newBookingTitle')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          {form.vehicle.label ? (
            <LoanerBookingVehicleStatus
              label={form.vehicle.label}
              check={form.vehicle}
              alternatives={form.vehicle.alternatives}
              onSwitch={form.setVehicleId}
            />
          ) : null}
          <div className='space-y-2'>
            <Label id='loaner-booking-customer-label'>{t('loaner.customer')}</Label>
            {editing ? (
              <p className='text-base font-medium md:text-sm'>{getLoanerBookingCustomerLabel(editing)}</p>
            ) : (
              <CustomerSearch value={form.customer} onChange={form.setCustomer} labelledBy='loaner-booking-customer-label' />
            )}
          </div>
          <LoanerBookingOrderField
            customerId={form.customerId}
            orders={form.orders}
            loading={form.ordersLoading}
            value={form.workshopOrderId}
            linked={editing}
            onChange={form.setWorkshopOrderId}
          />
          <LoanerBookingPeriodFields
            from={form.range.from}
            to={form.range.to}
            issue={form.periodState.issue}
            canUseOrderEnd={form.periodState.canUseOrderEnd}
            onFromChange={form.setFrom}
            onToChange={form.setTo}
            onQuickRange={form.periodState.applyQuickRange}
          />
          <LoanerPickerlNotice
            pickerl={fleet.find((vehicle) => vehicle.id === form.vehicleId)?.pickerl}
            from={form.range.from}
            to={form.range.to}
          />
          <LoanerBookingRateField rate={form.rate} />
          {form.conflict ? <LoanerOverlapAlert conflict={form.conflict} /> : null}
          <div className='space-y-2'>
            <Label htmlFor='booking-notes'>{t('loaner.note.field')}</Label>
            <Textarea
              id='booking-notes'
              className='flex min-h-[88px] w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm'
              placeholder={t('loaner.note.placeholder')}
              value={form.notes}
              onChange={(event) => form.setNotes(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' className='h-11' onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button className='h-11 px-6' onClick={form.save} disabled={form.pending || form.blocked}>
            {t(submitLabelKey(Boolean(editing), form.periodState.issue))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
