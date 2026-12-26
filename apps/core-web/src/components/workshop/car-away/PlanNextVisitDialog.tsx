import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdateWorkshopOrder, useWorkshopResources } from '@/api/workshop'
import { DateField } from '@/components/ui/date-field'
import { TimeField } from '@/components/ui/time-field'
import { bayOccupiedMessage } from '@/features/workshop/planner/planner-bay-occupied'
import { scheduleFromLocalTimes } from '@/pages/workshop/workshop-schedule-date'
import { getErrorMessage } from '@/lib/error-utils'
import { formatLocalDateInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { CarAwayDialog } from './CarAwayDialog'
import { ChoiceField, Field } from './CarAwayFields'

const NO_MECHANIC = 'none'

/** Why the visit cannot be booked yet; null once it can. */
function missingSlotKey(date: string, bayId: string, window: object | null) {
  if (!date || !bayId) return 'carAway.missing.slot'
  return window ? null : 'carAway.missing.endAfterStart'
}

/** The server's refusal in words; a taken bay names who holds it. */
function planErrorText(error: unknown, t: TFunction<'workshop'>): string | null {
  if (!error) return null
  return bayOccupiedMessage(error, t, DEFAULT_TIME_ZONE) ?? getErrorMessage(error, t('carAway.failed'))
}

/** Books the next visit with the existing reschedule write, so the planner checks the bay. */
export function PlanNextVisitDialog({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const update = useUpdateWorkshopOrder()
  const { data: resources } = useWorkshopResources()
  const [date, setDate] = useState('')
  const [start, setStart] = useState('08:00')
  const [end, setEnd] = useState('10:00')
  const [bayId, setBayId] = useState('')
  const [mechanicId, setMechanicId] = useState(NO_MECHANIC)
  const today = formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE)
  // Noon UTC is the same calendar day in the workshop time zone.
  const window = date && start && end ? scheduleFromLocalTimes(`${date}T12:00:00Z`, start, end, DEFAULT_TIME_ZONE) : null
  const missing = missingSlotKey(date, bayId, window)

  const submit = () => {
    if (!window) return
    update.mutate(
      { id: orderId, bayId, mechanicId: mechanicId === NO_MECHANIC ? null : mechanicId, ...window },
      { onSuccess: onClose },
    )
  }

  return (
    <CarAwayDialog
      title={t('carAway.plan')}
      submitLabel={t('carAway.confirmPlan')}
      reason={missing ? t(missing) : null}
      pending={update.isPending}
      error={planErrorText(update.error, t)}
      onSubmit={submit}
      onClose={onClose}
    >
      <Field id="next-visit-date" label={t('carAway.date')} required>
        <DateField id="next-visit-date" required minDate={today} value={date} onChange={setDate} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id="next-visit-start" label={t('carAway.start')} required>
          <TimeField id="next-visit-start" required value={start} onChange={setStart} />
        </Field>
        <Field id="next-visit-end" label={t('carAway.end')} required>
          <TimeField id="next-visit-end" required value={end} onChange={setEnd} />
        </Field>
      </div>
      <ChoiceField
        id="next-visit-bay"
        label={t('carAway.bay')}
        placeholder={t('carAway.choose')}
        required
        value={bayId}
        options={(resources?.bays ?? []).filter((bay) => bay.isActive).map((bay) => ({ value: bay.id, label: bay.name }))}
        onChange={setBayId}
      />
      <ChoiceField
        id="next-visit-mechanic"
        label={t('carAway.mechanic')}
        placeholder={t('carAway.choose')}
        value={mechanicId}
        options={[
          { value: NO_MECHANIC, label: t('orderHeader.unassigned') },
          ...(resources?.mechanics ?? []).filter((m) => m.isActive).map((m) => ({ value: m.id, label: m.name })),
        ]}
        onChange={setMechanicId}
      />
    </CarAwayDialog>
  )
}
