import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { LoanerPeriodIssue, LoanerQuickRange } from './loaner-datetime'

type Props = {
  from: string
  to: string
  issue: LoanerPeriodIssue | null
  canUseOrderEnd: boolean
  onFromChange: (value: string) => void
  onToChange: (value: string) => void
  onQuickRange: (kind: LoanerQuickRange) => void
}

export function LoanerBookingPeriodFields({
  from,
  to,
  issue,
  canUseOrderEnd,
  onFromChange,
  onToChange,
  onQuickRange,
}: Props) {
  const { t } = useTranslation('workshop')
  const quickLabels: Record<LoanerQuickRange, string> = {
    oneDay: t('loaner.period.oneDay'),
    twoDays: t('loaner.period.twoDays'),
    untilOrder: t('loaner.period.untilOrder'),
  }
  const issueLabels: Record<LoanerPeriodIssue, string> = {
    endInPast: t('loaner.period.endInPast'),
    startInPast: t('loaner.period.startInPast'),
    tooLong: t('loaner.period.tooLong'),
  }
  const quickRanges: LoanerQuickRange[] = canUseOrderEnd
    ? ['oneDay', 'twoDays', 'untilOrder']
    : ['oneDay', 'twoDays']

  return (
    <div className='space-y-3'>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-2'>
          <Label htmlFor='booking-from'>{t('loaner.plannedFrom')}</Label>
          <Input
            id='booking-from'
            type='datetime-local'
            step={900}
            value={from}
            onChange={(event) => onFromChange(event.target.value)}
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='booking-to'>{t('loaner.plannedTo')}</Label>
          <Input
            id='booking-to'
            type='datetime-local'
            step={900}
            value={to}
            onChange={(event) => onToChange(event.target.value)}
          />
        </div>
      </div>
      <div className='flex flex-wrap items-center gap-2' role='group' aria-label={t('loaner.period.quick')}>
        {quickRanges.map((kind) => (
          <Button
            key={kind}
            type='button'
            variant='outline'
            size='sm'
            onClick={() => onQuickRange(kind)}
          >
            {quickLabels[kind]}
          </Button>
        ))}
      </div>
      {issue ? (
        <p
          role='alert'
          data-testid='booking-period-issue'
          className={issue === 'endInPast' ? 'text-sm text-destructive' : 'text-sm text-warning'}
        >
          {issueLabels[issue]}
        </p>
      ) : null}
    </div>
  )
}
