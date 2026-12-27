import { useTranslation } from 'react-i18next'

import type { MyLeaveResponse } from '@/api/hr'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatDate, formatIsoDateOnly } from '@/lib/format'

/** The office's request to use up leave, with its date. */
export function LeaveReminderAlert({ leave }: { leave: MyLeaveResponse | undefined }) {
  const { t } = useTranslation('hr')
  const reminder = leave?.reminder
  if (!reminder) return null
  return (
    <Alert data-testid='leave-reminder'>
      <AlertTitle>{t('leave.yearEnd.reminderTitle')}</AlertTitle>
      <AlertDescription>
        {t('leave.yearEnd.reminderText', {
          sentOn: formatDate(reminder.sentAt),
          expiresOn: reminder.expiresOn ? formatIsoDateOnly(reminder.expiresOn) : '–',
        })}
      </AlertDescription>
    </Alert>
  )
}
