import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { useForfeitLeave, useRevertLeaveForfeiture, useSendLeaveReminder, type LeaveYearEnd, type LeaveYearEndEmployee } from '@/api/hr-leave-year-end'
import { Badge } from '@/components/ui/badge'
import {
  createHrLeaveForfeitAction,
  createHrLeaveForfeitRevertAction,
  createHrLeaveRemindAction,
  type HrLeaveForfeitRecord,
} from '@/features/actions/hr-leave-year-end-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate, formatIsoDateOnly } from '@/lib/format'
import { formatDays } from './leave-year-end'

type Handlers = {
  onRemind: (employeeId: string) => void
  onForfeit: (record: HrLeaveForfeitRecord, reason: string) => void
  onRevert: (id: string) => void
}

function PersonLeave({ person, onRemind, onForfeit, onRevert }: { person: LeaveYearEndEmployee } & Handlers) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const days = (minutes: number) => formatDays(minutes, person.averageWorkdayMinutes)
  return (
    <li className='space-y-2 rounded-md border p-3' data-testid={`open-leave-${person.employeeId}`}>
      <p className='font-medium'>{person.name}</p>
      <ul className='space-y-2'>
        {person.lots.map((lot) => (
          <li key={lot.originYear} className='flex flex-wrap items-center gap-x-2 gap-y-1 text-sm'>
            <span>
              {t('leave.yearEnd.lot', { year: lot.originYear, days: days(lot.minutes), date: formatIsoDateOnly(lot.expiresOn) })}
            </span>
            {lot.expiring ? <Badge variant='destructive'>{t('leave.yearEnd.expiring')}</Badge> : null}
            {lot.expiring && lot.strikable ? (
              <RegistryActionButton
                action={createHrLeaveForfeitAction(t)}
                record={{
                  id: `${person.employeeId}-${lot.originYear}`,
                  employeeId: person.employeeId,
                  originYear: lot.originYear,
                  minutes: lot.minutes,
                  summary: t('leave.yearEnd.forfeitSummary', { name: person.name, year: lot.originYear, days: days(lot.minutes) }),
                }}
                runContext={{ onForfeit }}
                access={access}
                variant='outline'
                className='min-h-11'
              />
            ) : null}
          </li>
        ))}
      </ul>
      {person.forfeitures.map((entry) => (
        <div key={entry.id} className='flex flex-wrap items-center gap-2 text-sm text-muted-foreground'>
          <span>
            {t('leave.yearEnd.struck', { year: entry.originYear, days: days(entry.minutes), reason: entry.reason })}
          </span>
          <RegistryActionButton
            action={createHrLeaveForfeitRevertAction(t)}
            record={{ id: entry.id }}
            runContext={{ onRevert }}
            access={access}
            className='min-h-11'
          />
        </div>
      ))}
      {person.lots.length > 0 ? (
        <div className='flex flex-wrap items-center gap-2'>
          <RegistryActionButton
            action={createHrLeaveRemindAction(t)}
            record={{ id: person.employeeId }}
            runContext={{ onRemind }}
            access={access}
            className='min-h-11'
          />
          {person.lastReminderAt ? (
            <span className='text-sm'>{t('leave.yearEnd.remindedOn', { date: formatDate(person.lastReminderAt) })}</span>
          ) : null}
          {person.hasLogin ? null : <span className='text-sm text-muted-foreground'>{t('leave.yearEnd.noLogin')}</span>}
        </div>
      ) : null}
    </li>
  )
}

export function LeaveYearEndOpenLeave({ data }: { data: LeaveYearEnd }) {
  const { t } = useTranslation('hr')
  const remind = useSendLeaveReminder()
  const forfeit = useForfeitLeave()
  const revert = useRevertLeaveForfeiture()
  const feedback = (message: string) => ({
    onSuccess: () => toast.success(message),
    onError: (error: unknown) => toast.error(getErrorMessage(error, t('leave.yearEnd.failed'))),
  })
  const people = data.employees.filter((person) => person.lots.length > 0 || person.forfeitures.length > 0)

  return (
    <section className='space-y-3' aria-labelledby='leave-open-heading'>
      <h3 id='leave-open-heading' className='font-semibold'>
        {t('leave.yearEnd.openLeave', { year: data.currentYear })}
      </h3>
      {people.length === 0 ? (
        <p className='text-sm text-muted-foreground'>{t('leave.yearEnd.noOpenLeave')}</p>
      ) : (
        <ul className='space-y-2'>
          {people.map((person) => (
            <PersonLeave
              key={person.employeeId}
              person={person}
              onRemind={(employeeId) => remind.mutate(employeeId, feedback(t('leave.yearEnd.reminded')))}
              onForfeit={({ employeeId, originYear, minutes }, reason) =>
                forfeit.mutate({ employeeId, originYear, minutes, reason }, feedback(t('leave.yearEnd.forfeited')))
              }
              onRevert={(id) => revert.mutate(id, feedback(t('leave.yearEnd.reverted')))}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
