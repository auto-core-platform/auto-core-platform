import { useCallback } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { PunchResponse } from '@/api/hr'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatTimeInZone } from '@/lib/format/display'

/** AUT-2319 / AUT-3000: name the order tasks a punch, cancel or correction paused; "Kommen" does not resume them. */
export function withPausedTasksMessage(t: TFunction<'hr'>, message: string, paused: PunchResponse['pausedTasks']): string {
  if (!paused?.length) return message
  return t('punchConfirm.withPausedTasks', { message, title: paused[0].title, count: paused.length })
}

/** Shared success receipt for every punch surface (clock page, mechanic queue, phone sheet). */
export function usePunchConfirmation(timezone: string | undefined) {
  const { t } = useTranslation('hr')

  return useCallback(
    (response: PunchResponse, employeeName?: string) => {
      const time = formatTimeInZone(response.event.occurredAt, timezone ?? DEFAULT_TIME_ZONE) ?? ''
      const base = t(`punchConfirm.${response.event.type}`, { time })
      const message = withPausedTasksMessage(t, base, response.pausedTasks)
      toast.success(employeeName ? t('punchConfirm.forEmployee', { name: employeeName, message }) : message)
    },
    [t, timezone],
  )
}
