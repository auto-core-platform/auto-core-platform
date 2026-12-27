import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRecordVehicleMileage } from '@/api/vehicle-mileage'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'

const INPUT_ID = 'vehicle-mileage-input'
const REASON_ID = 'vehicle-mileage-reason'

function disabledReasonKey(parsed: ReturnType<typeof parseOdometer>) {
  if (!parsed.valid) return 'detail.mileage.invalid'
  return parsed.value === undefined ? 'detail.mileage.missing' : null
}

/** Records a reading; one below the current value needs the second, explicit button text. */
export function VehicleMileageForm({
  vehicleId,
  currentMileage,
  onClose,
}: {
  vehicleId: string
  currentMileage: number | null
  onClose: () => void
}) {
  const { t } = useTranslation('vehicles')
  const record = useRecordVehicleMileage(vehicleId)
  const [text, setText] = useState('')
  const parsed = parseOdometer(text)
  const reasonKey = disabledReasonKey(parsed)
  const reason = reasonKey ? t(reasonKey) : null
  const lower = parsed.value !== undefined && currentMileage !== null && parsed.value < currentMileage

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (reasonKey || parsed.value === undefined) return
    try {
      await record.mutateAsync({ mileage: parsed.value, ...(lower ? { confirmLower: true } : {}) })
      toast.success(t('detail.mileage.saved'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('detail.mileage.saveFailed')))
    }
  }

  return (
    <form className='space-y-2' onSubmit={(event) => void submit(event)} noValidate>
      <Label htmlFor={INPUT_ID} className={REQUIRED_LABEL_CLASS}>{t('detail.mileage.input')}</Label>
      <Input
        id={INPUT_ID}
        aria-required
        aria-invalid={!parsed.valid}
        inputMode='numeric'
        autoComplete='off'
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {lower ? (
        <Alert role='alert'>
          <AlertDescription>{t('detail.mileage.lower', { km: formatNumber(currentMileage) })}</AlertDescription>
        </Alert>
      ) : null}
      <div className='flex flex-wrap gap-2'>
        <Button
          type='submit'
          size='sm'
          disabled={reason !== null || record.isPending}
          aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
        >
          {lower ? t('detail.mileage.saveLower') : t('detail.mileage.save')}
        </Button>
        <Button type='button' size='sm' variant='outline' data-action-exempt='ui-state' onClick={onClose}>
          {t('detail.mileage.cancel')}
        </Button>
      </div>
      <DisabledReason id={REASON_ID} reason={reason} />
    </form>
  )
}
