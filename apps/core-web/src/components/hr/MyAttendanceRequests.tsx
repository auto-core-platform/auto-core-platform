import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useHrMeClock } from '@/api/hr'
import { useMyAttendanceRequests } from '@/api/hr-attendance-requests'
import { useAccess } from '@/access/use-access'
import { StatusBadge } from '@/components/status/StatusBadge'
import { canRequestAttendanceCorrection, createAttendanceRequestAction } from '@/features/actions/hr-attendance-request-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { requestSummary } from './attendance-request'
import { AttendanceRequestDialog } from './AttendanceRequestDialog'

const NO_RECORD = {}

/** AUT-3022: ask for a wrong or forgotten punch and see what became of it. Only for the own punches. */
export function MyAttendanceRequests({ timezone }: { timezone: string }) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const { data: requests = [] } = useMyAttendanceRequests(canRequestAttendanceCorrection(access))
  const action = useMemo(() => createAttendanceRequestAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const context = useMemo(() => ({ onOpen: () => setOpen(true) }), [])
  usePublishPageActions(definitions, NO_RECORD, context, access)

  if (!canRequestAttendanceCorrection(access)) return null

  return (
    <section className='space-y-2' data-testid='my-attendance-requests' aria-label={t('clock.request.mine')}>
      <RegistryActionButton action={action} record={NO_RECORD} runContext={context} access={access} className='min-h-11 max-sm:w-full' />
      {requests.length > 0 ? (
        <ul className='space-y-2'>
          {requests.map((request) => (
            <li key={request.id} className='flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-sm'>
              <span>{requestSummary(request, timezone)}</span>
              <StatusBadge status={request.status} label={t(`clock.request.status.${request.status}`)} />
              {request.decisionNote ? <span className='w-full text-muted-foreground'>{request.decisionNote}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <AttendanceRequestDialog open={open} timezone={timezone} onClose={() => setOpen(false)} />
    </section>
  )
}

/** Prop-free entry for the lazily loaded phone punch sheet. */
export function PunchSheetAttendanceRequests() {
  const { data: clock } = useHrMeClock()
  return clock ? (
    <div className='mt-4'>
      <MyAttendanceRequests timezone={clock.timezone} />
    </div>
  ) : null
}
