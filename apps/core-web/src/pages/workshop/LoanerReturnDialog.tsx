import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useLoanerReturnCostPreview,
  useReturnLoanerBooking,
  type LoanerBooking,
} from '@/api/loaner-vehicles'
import { getErrorMessage } from '@/lib/error-utils'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { LoanerNumberField } from './LoanerProtocolFields'
import { LoanerReturnCostSection } from './LoanerReturnCostSection'
import { LoanerReturnHandoverSummary } from './LoanerReturnHandoverSummary'
import { computeLoanerReturnDiff } from './loaner-return-summary'
import { hasLoanerProtocolErrors, validateLoanerProtocol, type LoanerProtocolErrors } from './loaner-protocol-validation'
import {
  buildReturnCostPayload,
  checkLoanerReturnCost,
  initialReturnCostForm,
  type LoanerReturnCostForm,
} from './loaner-return-cost'

type Props = {
  booking: LoanerBooking | null
  onClose: () => void
}

/** Return protocol with the cost proposal (actual days x daily rate); the form state resets per booking. */
export function LoanerReturnDialog({ booking, onClose }: Props) {
  return <LoanerReturnDialogBody key={booking?.id ?? 'none'} booking={booking} onClose={onClose} />
}

function LoanerReturnDialogBody({ booking, onClose }: Props) {
  const { t } = useTranslation('workshop')
  const returnLoaner = useReturnLoanerBooking()
  const { data: preview, isError: previewFailed } = useLoanerReturnCostPreview(booking?.id ?? null)
  const [odometer, setOdometer] = useState('')
  const [fuel, setFuel] = useState('')
  const [damageNotes, setDamageNotes] = useState('')
  const [errors, setErrors] = useState<LoanerProtocolErrors>({})
  const [costForm, setCostForm] = useState<LoanerReturnCostForm | null>(null)

  const diff = computeLoanerReturnDiff({
    odometerOut: booking?.odometerOut ?? null,
    fuelOut: booking?.fuelOut ?? null,
    damageNotesOut: booking?.damageNotesOut ?? null,
    odometer,
    fuel,
    damageNotes,
  })

  useEffect(() => {
    setCostForm(preview ? initialReturnCostForm(preview) : null)
  }, [preview])

  function validate() {
    const fieldErrors = validateLoanerProtocol({ odometer, fuel, minOdometer: booking?.odometerOut })
    setErrors(fieldErrors)
    if (hasLoanerProtocolErrors(fieldErrors)) return false
    const check = preview && costForm ? checkLoanerReturnCost(costForm, preview) : 'ok'
    if (check !== 'ok') {
      toast.error(t(`loaner.toast.cost.${check}`))
      return false
    }
    return true
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!booking || !validate()) return
    try {
      const result = await returnLoaner.mutateAsync({
        id: booking.id,
        data: {
          odometerIn: Number(odometer),
          fuelIn: Number(fuel),
          damageNotesIn: damageNotes.trim() || undefined,
          ...(preview && costForm ? buildReturnCostPayload(costForm, preview) : {}),
        },
      })
      if (result?.feeOutcome === 'ORDER_INVOICED') {
        toast.warning(t('loaner.toast.returnOrderInvoiced'))
      } else {
        toast.success(t('loaner.toast.returnSuccess'))
      }
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.returnFailed')))
    }
  }

  return (
    <Dialog open={Boolean(booking)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('loaner.returnTitle')}</DialogTitle>
        </DialogHeader>
        <form className='space-y-4' noValidate onSubmit={handleSubmit}>
          {booking ? <LoanerReturnHandoverSummary booking={booking} preview={preview} diff={diff} /> : null}
          <LoanerNumberField
            id='return-odometer'
            label={t('loaner.odometer')}
            value={odometer}
            error={errors.odometer}
            min={booking?.odometerOut ?? undefined}
            onChange={setOdometer}
          />
          <LoanerNumberField
            id='return-fuel'
            label={t('loaner.fuel')}
            value={fuel}
            error={errors.fuel}
            onChange={setFuel}
          />
          {preview && costForm ? (
            <LoanerReturnCostSection preview={preview} fuelIn={fuel} form={costForm} onChange={setCostForm} />
          ) : null}
          {previewFailed ? <p className='text-sm text-destructive'>{t('loaner.cost.previewFailed')}</p> : null}
          <div className='space-y-2'>
            <Label htmlFor='return-damage'>{t('loaner.damageIn')}</Label>
            <textarea
              id='return-damage'
              className='flex min-h-[100px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
              value={damageNotes}
              onChange={(event) => setDamageNotes(event.target.value)}
            />
          </div>
          <DialogFooter className='gap-2 sm:gap-0'>
            <DialogClose asChild>
              <Button type='button' variant='outline'>
                {t('actions.cancel')}
              </Button>
            </DialogClose>
            <Button type='submit' className='h-11 px-6 text-base' disabled={returnLoaner.isPending || previewFailed}>
              {t('loaner.saveReturn')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
