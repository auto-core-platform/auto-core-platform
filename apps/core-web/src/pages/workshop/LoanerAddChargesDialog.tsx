import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAddLoanerCharges, useLoanerCharges } from '@/api/loaner-charges'
import {
  fetchLoanerDrivenBookings,
  getLoanerBookingCustomerLabel,
  loanerKeys,
  useLoanerReturnCostPreview,
  type LoanerBooking,
} from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { LoanerChargeRows } from './LoanerChargeRows'
import { LoanerDialogShell } from './LoanerDialogShell'
import { useLoanerChargeDrafts } from './use-loaner-charge-drafts'

/** Returned loans of the vehicle, newest first. */
function useReturnedLoans(vehicleId: string) {
  return useQuery<LoanerBooking[]>({
    queryKey: [...loanerKeys.all, 'returned', vehicleId],
    queryFn: async () => {
      const { data } = await fetchLoanerDrivenBookings(vehicleId)
      return data
        .filter((booking) => booking.status === 'RETURNED')
        .sort((a, b) => String(b.returnedAt).localeCompare(String(a.returnedAt)))
    },
  })
}

function ExistingCharges({ bookingId }: { bookingId: string }) {
  const { t } = useTranslation('workshop')
  const { data } = useLoanerCharges(bookingId)
  if (!data?.data.length) return null
  return (
    <ul className='space-y-1 text-sm' data-testid='loaner-existing-charges'>
      {data.data.map((charge) => (
        <li key={charge.id} className='flex flex-wrap items-center justify-between gap-2'>
          <span className='min-w-0'>
            {charge.description} · {t(`loaner.charges.states.${charge.state}`)}
          </span>
          <span className='flex items-center gap-2 tabular-nums'>
            {formatCurrency(charge.amountCents / 100)}
            {charge.attachmentDataUrl ? (
              <a
                className='inline-flex min-h-11 items-center underline'
                href={charge.attachmentDataUrl}
                download={charge.attachmentName ?? 'bescheid'}
              >
                {t('loaner.charges.openNotice')}
              </a>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  )
}

function AddForm({ booking, onClose }: { booking: LoanerBooking; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const { data: preview } = useLoanerReturnCostPreview(booking.id)
  const blocked = preview && !preview.nonTaxableAccountSet ? preview.nonTaxableKinds : []
  const charges = useLoanerChargeDrafts(blocked)
  const add = useAddLoanerCharges()
  const reason = charges.drafts.length === 0 ? t('loaner.charges.addFirst') : null

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!charges.validate()) return
    try {
      const result = await add.mutateAsync({ bookingId: booking.id, charges: charges.inputs(false) })
      toast.success(t(result.open ? 'loaner.charges.savedOpen' : 'loaner.charges.savedOnOrder'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('loaner.charges.saveFailed')))
    }
  }

  return (
    <form className='space-y-4' noValidate onSubmit={submit}>
      <ExistingCharges bookingId={booking.id} />
      <LoanerChargeRows charges={charges} />
      <DialogFooter className='gap-2 sm:gap-0'>
        <DialogClose asChild>
          <Button type='button' variant='outline' className='h-11'>
            {t('actions.cancel')}
          </Button>
        </DialogClose>
        <div className='flex flex-col gap-1'>
          <Button
            type='submit'
            className='h-11 px-6'
            disabled={Boolean(reason) || add.isPending}
            aria-describedby={disabledReasonDescribedBy('add-charges-reason', reason)}
          >
            {t('loaner.charges.save')}
          </Button>
          <DisabledReason id='add-charges-reason' reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}

function AddChargesBody({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const { data, isError } = useReturnedLoans(vehicleId)
  const [chosen, setChosen] = useState('')
  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('loaner.charges.loadFailed')}
      </p>
    )
  }
  if (!data) return <p className='text-sm text-muted-foreground'>{t('loaner.correction.loading')}</p>
  const booking = data.find((candidate) => candidate.id === chosen) ?? data[0]
  if (!booking) return <p className='text-sm text-muted-foreground'>{t('loaner.correction.empty')}</p>
  return (
    <div className='space-y-4'>
      <div className='space-y-2'>
        <Label htmlFor='add-charges-booking'>{t('loaner.charges.booking')}</Label>
        <Select value={booking.id} onValueChange={setChosen}>
          <SelectTrigger id='add-charges-booking' className='h-11'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {data.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {getLoanerBookingCustomerLabel(candidate)}
                {candidate.returnedAt ? ` · ${formatDateTime(candidate.returnedAt)}` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <AddForm key={booking.id} booking={booking} onClose={onClose} />
    </div>
  )
}

/** Fines and tolls that arrive after the return, added to one of the vehicle's returned loans. */
export function LoanerAddChargesDialog({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <LoanerDialogShell title={t('loaner.charges.addTitle')} onClose={onClose}>
      <AddChargesBody vehicleId={vehicleId} onClose={onClose} />
    </LoanerDialogShell>
  )
}
