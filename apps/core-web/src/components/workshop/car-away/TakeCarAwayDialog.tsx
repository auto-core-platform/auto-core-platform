import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTakeCarAway } from '@/api/workshop'
import { Input } from '@/components/ui/input'
import { IntegerInput } from '@/components/ui/integer-input'
import { getErrorMessage } from '@/lib/error-utils'
import { CarAwayDialog } from './CarAwayDialog'
import { ChoiceField, Field } from './CarAwayFields'
import { CAR_AWAY_REASONS, emptyTakeDraft, takeBlocker, takePayload, type TakeDraft } from './car-away-model'

export function TakeCarAwayDialog({
  orderId,
  customerName,
  loanerOut,
  onClose,
}: {
  orderId: string
  customerName: string
  loanerOut: boolean
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const [draft, setDraft] = useState<TakeDraft>(() => emptyTakeDraft(customerName))
  const take = useTakeCarAway(orderId)
  const set = (patch: Partial<TakeDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const blocker = takeBlocker(draft, loanerOut)
  const yesNo = [
    { value: 'yes', label: t('carAway.yes') },
    { value: 'no', label: t('carAway.no') },
  ]
  return (
    <CarAwayDialog
      title={t('carAway.take')}
      submitLabel={t('carAway.confirmTake')}
      reason={blocker ? t(blocker) : null}
      pending={take.isPending}
      error={take.error ? getErrorMessage(take.error, t('carAway.failed')) : null}
      onSubmit={() => take.mutate(takePayload(draft, loanerOut), { onSuccess: onClose })}
      onClose={onClose}
    >
      <ChoiceField
        id="car-away-reason"
        label={t('carAway.reason')}
        placeholder={t('carAway.choose')}
        required
        value={draft.reason}
        options={CAR_AWAY_REASONS.map((value) => ({ value, label: t(`carAway.reasons.${value}`) }))}
        onChange={(value) => set({ reason: value as TakeDraft['reason'] })}
      />
      <Field id="car-away-reason-note" label={t('carAway.reasonNote')} required={draft.reason === 'OTHER'}>
        <Input id="car-away-reason-note" maxLength={500} value={draft.reasonNote} onChange={(e) => set({ reasonNote: e.target.value })} />
      </Field>
      <Field id="car-away-odometer" label={t('carAway.odometer')} required>
        <IntegerInput id="car-away-odometer" aria-required value={draft.odometer} onValueChange={(odometer) => set({ odometer })} />
      </Field>
      <Field id="car-away-taken-by" label={t('carAway.takenBy')} required>
        <Input id="car-away-taken-by" aria-required maxLength={200} value={draft.takenBy} onChange={(e) => set({ takenBy: e.target.value })} />
      </Field>
      <ChoiceField
        id="car-away-drivable"
        label={t('carAway.drivable')}
        placeholder={t('carAway.choose')}
        required
        value={draft.drivable}
        options={yesNo}
        onChange={(value) => set({ drivable: value as TakeDraft['drivable'] })}
      />
      <Field id="car-away-safety-note" label={t('carAway.safetyNote')}>
        <Input id="car-away-safety-note" maxLength={500} value={draft.safetyNote} onChange={(e) => set({ safetyNote: e.target.value })} />
      </Field>
      {draft.drivable === 'no' ? (
        <Field id="car-away-manager-reason" label={t('carAway.managerReason')} required>
          <Input id="car-away-manager-reason" aria-required maxLength={500} value={draft.managerReason} onChange={(e) => set({ managerReason: e.target.value })} />
        </Field>
      ) : null}
      {loanerOut ? (
        <ChoiceField
          id="car-away-loaner"
          label={t('carAway.loaner')}
          placeholder={t('carAway.choose')}
          required
          value={draft.loanerReturns}
          options={yesNo}
          onChange={(value) => set({ loanerReturns: value as TakeDraft['loanerReturns'] })}
        />
      ) : null}
    </CarAwayDialog>
  )
}
