import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LOANER_TIME_REASONS, type LoanerTimeReason } from './loaner-actual-time'
import type { LoanerActualTime } from './use-loaner-actual-time'

function TimeError({ id, text }: { id: string; text: string | null }) {
  return text ? (
    <p id={id} role='alert' className='text-sm text-destructive'>
      {text}
    </p>
  ) : null
}

function ReasonField({ id, time }: { id: string; time: LoanerActualTime }) {
  const { t } = useTranslation('workshop')
  const error = time.reasonMissing ? t('loaner.time.issue.reason') : null
  return (
    <div className='space-y-2'>
      <Label htmlFor={id}>{t('loaner.time.reason')}</Label>
      <Select value={time.reason} onValueChange={(next) => time.setReason(next as LoanerTimeReason)}>
        <SelectTrigger id={id} className='h-11' aria-required aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined}>
          <SelectValue placeholder={t('loaner.time.reasonPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {LOANER_TIME_REASONS.map((reason) => (
            <SelectItem key={reason} value={reason}>
              {t(`loaner.time.reasons.${reason}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <TimeError id={`${id}-error`} text={error} />
    </div>
  )
}

/** Real time of a hand-over or return: filled with now, an earlier one is possible. */
export function LoanerTimeField({ id, label, time }: { id: string; label: string; time: LoanerActualTime }) {
  const { t } = useTranslation('workshop')
  const error = time.issue ? t(`loaner.time.issue.${time.issue}`) : null
  return (
    <>
      <div className='space-y-2'>
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type='datetime-local'
          className='h-11'
          value={time.value}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => time.setValue(event.target.value)}
        />
        <TimeError id={`${id}-error`} text={error} />
      </div>
      {time.needsReason ? <ReasonField id={`${id}-reason`} time={time} /> : null}
    </>
  )
}
