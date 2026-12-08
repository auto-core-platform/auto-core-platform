import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { PunchResponse } from '@/api/hr'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { formatTimeInZone } from '@/lib/format/display'

/** Shared success receipt for every punch surface (clock page, mechanic queue, phone sheet). */
export function usePunchConfirmation(timezone: string | undefined) {
  const { t } = useTranslation('hr')

  return useCallback(
    (response: PunchResponse, employeeName?: string) => {
      const time = formatTimeInZone(response.event.occurredAt, timezone ?? DEFAULT_TIME_ZONE) ?? ''
      const message = t(`punchConfirm.${response.event.type}`, { time })
      toast.success(employeeName ? t('punchConfirm.forEmployee', { name: employeeName, message }) : message)
    },
    [t, timezone],
  )
}
