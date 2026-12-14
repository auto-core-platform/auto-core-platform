import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type LeaveRequest,
  useDecideLeave,
  useLeaveSettings,
  usePendingLeave,
  useUpdateLeaveSettings,
} from '@/api/hr'
import { useAccess } from '@/access/use-access'
import { LeaveMinutesSummary } from '@/components/hr/LeaveMinutesSummary'
import { LeaveRejectDialog } from '@/components/hr/LeaveRejectDialog'
import { Button } from '@/components/ui/button'
import { canManageHr } from '@/features/actions/action-role-predicates'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'

type LeavePendingRequestsProps = {
  /** Average workday minutes per employee (days instead of minutes). */
  averageWorkdayMinutes: (employeeId: string) => number
}

type LeavePendingSectionProps = {
  employees: readonly { id: string; averageWorkdayMinutes?: number }[]
}

/** The approval section for managers only; other roles never load the open requests. */
export function LeavePendingSection({ employees }: LeavePendingSectionProps) {
  const access = useAccess()
  if (!canManageHr(access)) return null
  return (
    <LeavePendingRequests
      averageWorkdayMinutes={(employeeId) => employees.find((employee) => employee.id === employeeId)?.averageWorkdayMinutes ?? 0}
    />
  )
}

function requestSummary(request: LeaveRequest): string {
  return `${request.employee?.name ?? ''}, ${formatIsoDateOnly(request.startOn)}–${formatIsoDateOnly(request.endOn)}`
}

function PendingRow({
  request,
  avgMinutes,
  busy,
  onApprove,
  onReject,
}: {
  request: LeaveRequest
  avgMinutes: number
  busy: boolean
  onApprove: () => void
  onReject: () => void
}) {
  const { t } = useTranslation('hr')
  return (
    <li
      data-testid={`leave-pending-${request.id}`}
      className='flex flex-wrap items-center justify-between gap-3 rounded-md border p-3'
    >
      <div className='min-w-0 space-y-0.5'>
        <p className='truncate text-sm font-medium'>{request.employee?.name}</p>
        <p className='text-sm text-muted-foreground'>
          {formatIsoDateOnly(request.startOn)}–{formatIsoDateOnly(request.endOn)}
          {' · '}
          <LeaveMinutesSummary minutes={request.minutesCharged} avgMinutesPerWorkday={avgMinutes} />
        </p>
        {request.note ? <p className='truncate text-sm text-muted-foreground'>{request.note}</p> : null}
      </div>
      <div className='flex gap-2 max-sm:w-full max-sm:[&_button]:min-h-11 max-sm:[&_button]:flex-1'>
        <Button type='button' size='sm' disabled={busy} onClick={onApprove}>{t('leave.pending.approve')}</Button>
        <Button type='button' size='sm' variant='outline' disabled={busy} onClick={onReject}>{t('leave.pending.reject')}</Button>
      </div>
    </li>
  )
}

/** Manager section: open requests with approve/reject (reason) and the tenant setting "Urlaub braucht Freigabe". */
export function LeavePendingRequests({ averageWorkdayMinutes }: LeavePendingRequestsProps) {
  const { t } = useTranslation('hr')
  const pendingQuery = usePendingLeave(true)
  const settingsQuery = useLeaveSettings(true)
  const updateSettings = useUpdateLeaveSettings()
  const decide = useDecideLeave()
  const [rejecting, setRejecting] = useState<LeaveRequest | null>(null)
  const pending = pendingQuery.data ?? []

  const run = async (
    input: Parameters<typeof decide.mutateAsync>[0],
    successMessage: string,
  ) => {
    try {
      await decide.mutateAsync(input)
      toast.success(successMessage)
      setRejecting(null)
    } catch (error) {
      toast.error(getErrorMessage(error, t('leave.pending.decideFailed')))
    }
  }

  const toggle = async (next: boolean) => {
    try {
      await updateSettings.mutateAsync({ requiresApproval: next })
    } catch (error) {
      toast.error(getErrorMessage(error, t('leave.pending.settingFailed')))
    }
  }

  return (
    <section className='space-y-4' aria-labelledby='pending-leave-heading' data-testid='leave-pending-section'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h3 id='pending-leave-heading' className='text-lg font-semibold'>
          {t('leave.pending.title', { count: pending.length })}
        </h3>
        <div className='flex min-h-11 items-center gap-2'>
          <Checkbox
            id='leave-requires-approval'
            checked={settingsQuery.data?.requiresApproval ?? false}
            disabled={settingsQuery.isLoading || updateSettings.isPending}
            onCheckedChange={(value) => void toggle(value === true)}
          />
          <Label htmlFor='leave-requires-approval' className='cursor-pointer'>{t('leave.pending.requireApproval')}</Label>
        </div>
      </div>
      {pending.length === 0 ? (
        <p className='text-sm text-muted-foreground' data-testid='leave-pending-empty'>{t('leave.pending.empty')}</p>
      ) : (
        <ul className='space-y-2'>
          {pending.map((request) => (
            <PendingRow
              key={request.id}
              request={request}
              avgMinutes={averageWorkdayMinutes(request.employeeId)}
              busy={decide.isPending}
              onApprove={() => void run({ id: request.id, decision: 'approve' }, t('leave.pending.approved'))}
              onReject={() => setRejecting(request)}
            />
          ))}
        </ul>
      )}
      {rejecting ? (
        <LeaveRejectDialog
          summary={requestSummary(rejecting)}
          pending={decide.isPending}
          onClose={() => setRejecting(null)}
          onConfirm={(reason) => void run({ id: rejecting.id, decision: 'reject', reason }, t('leave.pending.rejected'))}
        />
      ) : null}
    </section>
  )
}
