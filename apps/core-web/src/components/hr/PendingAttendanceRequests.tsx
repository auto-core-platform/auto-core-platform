import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useDecideAttendanceRequest,
  usePendingAttendanceRequests,
  type AttendanceRequest,
  type AttendanceRequestDecision,
} from '@/api/hr-attendance-requests'
import { useAccess } from '@/access/use-access'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  createAttendanceRequestDecisionActions,
  type AttendanceRequestDecisionContext,
} from '@/features/actions/hr-attendance-request-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { requestSummary } from './attendance-request'

const NO_RECORD = {}

function useDecision(): AttendanceRequestDecisionContext {
  const { t } = useTranslation('hr')
  const { mutateAsync } = useDecideAttendanceRequest()
  const run = useCallback(async (input: AttendanceRequestDecision, success: string) => {
    try {
      await mutateAsync(input)
      toast.success(success)
    } catch (error) {
      toast.error(getErrorMessage(error, t('clock.request.decideFailed')))
    }
  }, [mutateAsync, t])

  return useMemo(
    () => ({
      onApprove: (id) => void run({ id, decision: 'approve' }, t('clock.request.approved')),
      onReject: (id, reason) => void run({ id, decision: 'reject', reason }, t('clock.request.rejected')),
    }),
    [run, t],
  )
}

function toRows(requests: AttendanceRequest[], timezone: string, t: ReturnType<typeof useTranslation<'hr'>>['t']) {
  return requests.map((request) => {
    const summary = `${request.employeeName} · ${requestSummary(request, timezone)}`
    return { id: request.id, reason: request.reason, summary, actions: createAttendanceRequestDecisionActions(t, { id: request.id, summary }) }
  })
}

/** The review list of open correction requests: one click books the request, or it is rejected with a reason. */
export function PendingAttendanceRequests({ timezone }: { timezone: string }) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const { data: requests } = usePendingAttendanceRequests(true)
  const context = useDecision()
  const rows = useMemo(() => toRows(requests ?? [], timezone, t), [requests, timezone, t])
  const definitions = useMemo(() => rows.flatMap((row) => [row.actions.approve, row.actions.reject]), [rows])
  usePublishPageActions(definitions, NO_RECORD, context, access)

  if (rows.length === 0) return null

  return (
    <Alert data-testid='attendance-request-review'>
      <AlertTitle>{t('clock.request.reviewTitle', { count: rows.length })}</AlertTitle>
      <AlertDescription>
        <ul className='space-y-3'>
          {rows.map((row) => (
            <li key={row.id} className='flex flex-wrap items-center justify-between gap-2'>
              <span className='min-w-0'>
                <span className='block'>{row.summary}</span>
                <span className='block text-muted-foreground'>{row.reason}</span>
              </span>
              <span className='flex gap-2 max-sm:w-full max-sm:[&_button]:flex-1'>
                <RegistryActionButton action={row.actions.approve} record={NO_RECORD} runContext={context} access={access} size='sm' className='min-h-11' showIcon={false} />
                <RegistryActionButton action={row.actions.reject} record={NO_RECORD} runContext={context} access={access} size='sm' variant='outline' className='min-h-11' showIcon={false} />
              </span>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
