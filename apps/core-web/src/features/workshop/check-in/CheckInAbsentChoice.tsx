import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import type { CheckInAbsenceReason } from '@/api/workshop-check-in'
import type { CheckInAbsence } from './useCheckInAbsence'

const REASONS: readonly CheckInAbsenceReason[] = ['KEY_DROP', 'TOWING', 'DRIVER']
const ERROR_ID = 'check-in-absence-reason-error'

function ReasonOptions({ absence, missing }: { absence: CheckInAbsence; missing: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <fieldset className="mt-3" role="radiogroup" aria-required="true" aria-describedby={missing ? ERROR_ID : undefined}>
      <legend className="text-sm font-medium">
        {t('checkIn.absent.reasonLabel')}
        <span className="text-destructive" aria-hidden="true">
          {' *'}
        </span>
      </legend>
      {REASONS.map((reason) => (
        <label key={reason} className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="radio"
            name="check-in-absence-reason"
            className="h-5 w-5 accent-primary"
            value={reason}
            checked={absence.reason === reason}
            onChange={() => absence.setReason(reason)}
          />
          {t(`checkIn.absent.reasons.${reason}`)}
        </label>
      ))}
      {missing && (
        <p id={ERROR_ID} className="text-sm text-destructive" data-testid={ERROR_ID}>
          {t('checkIn.absent.reasonRequired')}
        </p>
      )}
    </fieldset>
  )
}

/** The switch above the signature: the customer is not there, so a reason replaces the signature (AUT-3913). */
export function CheckInAbsentChoice({ absence, missingReason }: { absence: CheckInAbsence; missingReason: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <section className="rounded-lg border border-muted bg-background p-4" data-testid="check-in-absent">
      <div className="flex items-center gap-1">
        <Checkbox
          id="check-in-customer-absent"
          className="min-h-11 min-w-11"
          checked={absence.absent}
          onCheckedChange={(value) => absence.setAbsent(value === true)}
        />
        <Label htmlFor="check-in-customer-absent" className="flex min-h-11 items-center pl-2">
          {t('checkIn.absent.toggle')}
        </Label>
        <InfoHint label={t('checkIn.absent.noticeAria')} data-testid="check-in-absent-info">
          <span className="block">{t('checkIn.absent.notice')}</span>
        </InfoHint>
      </div>
      {absence.absent && <ReasonOptions absence={absence} missing={missingReason} />}
    </section>
  )
}

/** The completed record: who took the vehicle in without the customer, and why. No signature field. */
export function CheckInAbsentRecord({
  reason,
  recordedByName,
}: {
  reason: CheckInAbsenceReason
  recordedByName: string | null | undefined
}) {
  const { t } = useTranslation('workshop')
  return (
    <section className="rounded-lg border border-muted bg-background p-4" data-testid="check-in-absent-record">
      <h3 className="text-lg font-medium">{t('checkIn.absent.toggle')}</h3>
      <p className="mt-2 text-sm">
        {t('checkIn.absent.reasonLabel')}: {t(`checkIn.absent.reasons.${reason}`)}
      </p>
      {recordedByName && <p className="text-sm">{t('checkIn.absent.recordedBy', { name: recordedByName })}</p>}
    </section>
  )
}
