import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AttendancePunchBar } from '@/components/hr/AttendancePunchBar'
import { PhonePunchSheet } from '@/components/navigation/PhonePunchSheet'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { HrClockResponse } from '@/api/hr'
import type { PunchClockPayload } from '@/api/hr'
import { getErrorStatus } from '@/lib/error-utils'

type MechanicQueuePunchProps = {
  clockResponse: HrClockResponse | undefined
  clockError: unknown
  isPunchPending: boolean
  onPunch: (type: PunchClockPayload['type']) => void
}

/**
 * Below lg the bottom bar is the one place to punch; the queue head only shows the current state as a chip
 * that opens the same sheet. From lg up the full punch bar stays in the head.
 */
export function MechanicQueuePunch({
  clockResponse,
  clockError,
  isPunchPending,
  onPunch,
}: MechanicQueuePunchProps) {
  const { t } = useTranslation('nav')
  const [sheetOpen, setSheetOpen] = useState(false)
  if (!clockResponse || getErrorStatus(clockError) === 403) return null

  return (
    <>
      <button
        type="button"
        className="flex min-h-11 items-center lg:hidden"
        data-testid="mechanic-queue-punch-chip"
        onClick={() => setSheetOpen(true)}
      >
        <span className="sr-only">{t('phoneNav.punchTitle')}</span>
        <StatusBadge status={clockResponse.state} />
      </button>
      <div className="max-lg:hidden">
        <AttendancePunchBar
          state={clockResponse.state}
          pending={isPunchPending}
          touchFriendly
          onPunch={onPunch}
        />
      </div>
      {sheetOpen ? <PhonePunchSheet open onOpenChange={setSheetOpen} /> : null}
    </>
  )
}
