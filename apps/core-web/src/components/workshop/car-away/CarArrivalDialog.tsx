import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCarArrival } from '@/api/workshop'
import { Input } from '@/components/ui/input'
import { IntegerInput } from '@/components/ui/integer-input'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/error-utils'
import { CarAwayDialog } from './CarAwayDialog'
import { Field } from './CarAwayFields'
import { arrivalBlocker, arrivalPayload, EMPTY_ARRIVAL, isLowerMileage, type ArrivalDraft } from './car-away-model'

export function CarArrivalDialog({
  orderId,
  previousOdometer,
  onClose,
}: {
  orderId: string
  /** Mileage recorded when the car left. */
  previousOdometer: number | null
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const [draft, setDraft] = useState<ArrivalDraft>(EMPTY_ARRIVAL)
  const arrival = useCarArrival(orderId)
  const set = (patch: Partial<ArrivalDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const blocker = arrivalBlocker(draft, previousOdometer)
  const lower = isLowerMileage(draft.odometer, previousOdometer)
  return (
    <CarAwayDialog
      title={t('carAway.arrive')}
      submitLabel={t('carAway.confirmArrive')}
      reason={blocker ? t(blocker) : null}
      pending={arrival.isPending}
      error={arrival.error ? getErrorMessage(arrival.error, t('carAway.failed')) : null}
      onSubmit={() => arrival.mutate(arrivalPayload(draft, previousOdometer), { onSuccess: onClose })}
      onClose={onClose}
    >
      <Field id="car-arrival-odometer" label={t('carAway.odometer')} required>
        <IntegerInput id="car-arrival-odometer" aria-required value={draft.odometer} onValueChange={(odometer) => set({ odometer })} />
      </Field>
      {lower ? (
        <Field id="car-arrival-lower" label={t('carAway.lowerReason', { km: previousOdometer })} required>
          <Input id="car-arrival-lower" aria-required maxLength={500} value={draft.lowerReason} onChange={(e) => set({ lowerReason: e.target.value })} />
        </Field>
      ) : null}
      <Field id="car-arrival-damage" label={t('carAway.damage')}>
        <Textarea id="car-arrival-damage" maxLength={2000} value={draft.damage} onChange={(e) => set({ damage: e.target.value })} />
      </Field>
    </CarAwayDialog>
  )
}
