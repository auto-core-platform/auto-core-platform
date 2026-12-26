import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useEmployeeProductivity, useSetEmployeeProductivity, type EmployeeProductivity } from '@/api/employees'
import { useReportDirty } from '@/components/hr/useReportDirty'
import { todayIso } from '@/components/labor/price-group-form'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'

type EmployeeProductivitySectionProps = {
  employeeId: string
  plannable: boolean
  canEdit: boolean
  onDirtyChange: (dirty: boolean) => void
}

const REASON_ID = 'employee-productivity-reason'

/** Whole percent from 0 to 100, else null. */
function parsePercent(value: string): number | null {
  const trimmed = value.trim()
  if (!/^\d{1,3}$/.test(trimmed)) return null
  const percent = Number(trimmed)
  return percent <= 100 ? percent : null
}

/** Productive share per person with a "valid from" date: only it counts as available workshop time (AUT-3943). */
export function EmployeeProductivitySection({ employeeId, plannable, canEdit, onDirtyChange }: EmployeeProductivitySectionProps) {
  const { t } = useTranslation('hr')
  const query = useEmployeeProductivity(employeeId)

  if (query.isLoading) return <p className='text-sm text-muted-foreground'>{t('employees.productivity.loading')}</p>
  if (!query.data) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('employees.productivity.loadFailed')}
      </p>
    )
  }
  return (
    <div className='space-y-3' data-testid='employee-productivity'>
      <div className='flex items-center gap-1'>
        <p className='text-sm font-medium' data-testid='employee-productivity-current'>
          {t('employees.productivity.current', { percent: query.data.currentPercent })}
        </p>
        <InfoHint label={t('employees.productivity.hintLabel')}>{t('employees.productivity.shareHint')}</InfoHint>
      </div>
      {plannable && query.data.currentPercent === 0 ? (
        <p className='text-sm text-destructive'>{t('employees.plannable.noCapacity')}</p>
      ) : null}
      {canEdit ? (
        <ProductivityForm
          key={query.data.currentPercent}
          employeeId={employeeId}
          currentPercent={query.data.currentPercent}
          onDirtyChange={onDirtyChange}
        />
      ) : null}
      <ProductivityHistory entries={query.data.entries} />
    </div>
  )
}

function ProductivityForm({
  employeeId,
  currentPercent,
  onDirtyChange,
}: {
  employeeId: string
  currentPercent: number
  onDirtyChange: (dirty: boolean) => void
}) {
  const { t } = useTranslation('hr')
  const mutation = useSetEmployeeProductivity(employeeId)
  const [today] = React.useState(todayIso)
  const [percentText, setPercentText] = React.useState(String(currentPercent))
  const [effectiveFrom, setEffectiveFrom] = React.useState(today)
  const percent = parsePercent(percentText)
  const changed = percentText.trim() !== String(currentPercent) || effectiveFrom !== today
  useReportDirty(changed, onDirtyChange)

  const reason = (() => {
    if (percent === null) return t('employees.productivity.reasonPercent')
    if (!effectiveFrom) return t('employees.productivity.reasonDate')
    return changed ? null : t('employees.productivity.reasonUnchanged')
  })()

  const save = async () => {
    if (percent === null || !effectiveFrom) return
    try {
      const saved = await mutation.mutateAsync({ effectiveFrom, productivePercent: percent })
      // A future or superseded date leaves today's share unchanged: the form is not remounted then.
      setPercentText(String(saved.currentPercent))
      setEffectiveFrom(today)
      toast.success(t('employees.productivity.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('employees.productivity.saveFailed')))
    }
  }

  return (
    <form noValidate className='space-y-3' onSubmit={guardDateSubmit(() => void save())}>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1'>
          <Label htmlFor='employee-productivity-percent' className={REQUIRED_LABEL_CLASS}>
            {t('employees.productivity.percent')}
          </Label>
          <Input
            id='employee-productivity-percent'
            inputMode='numeric'
            aria-required
            aria-invalid={percent === null}
            value={percentText}
            className='h-11'
            onChange={(event) => setPercentText(event.target.value)}
          />
        </div>
        <div className='space-y-1'>
          <Label htmlFor='employee-productivity-from' className={REQUIRED_LABEL_CLASS}>
            {t('employees.productivity.effectiveFrom')}
          </Label>
          <DateField
            id='employee-productivity-from'
            required
            value={effectiveFrom}
            className='h-11'
            onChange={setEffectiveFrom}
          />
        </div>
      </div>
      <div className='space-y-1'>
        <Button
          type='submit'
          className='min-h-11'
          disabled={reason !== null || mutation.isPending}
          aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
        >
          {t('employees.productivity.save')}
        </Button>
        <DisabledReason id={REASON_ID} reason={reason} />
      </div>
    </form>
  )
}

function ProductivityHistory({ entries }: { entries: EmployeeProductivity['entries'] }) {
  const { t } = useTranslation('hr')
  if (entries.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('employees.productivity.noHistory')}</p>
  }
  return (
    <ul className='space-y-1 text-sm' data-testid='employee-productivity-history'>
      {entries.map((entry) => (
        <li key={entry.effectiveFrom ?? 'start'} className='flex flex-wrap justify-between gap-2'>
          <span>
            {entry.effectiveFrom
              ? t('employees.productivity.from', { date: formatIsoDateOnly(entry.effectiveFrom) })
              : t('employees.productivity.fromStart')}
            {' · '}
            {t(`employees.roles.${entry.role}`)}
          </span>
          <span className='tabular-nums'>{entry.productivePercent} %</span>
        </li>
      ))}
    </ul>
  )
}
