import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useAccess } from '@/access/use-access'
import {
  type LeaveNotice,
  type LeaveRequest,
  useDecideLeave,
  useLeaveSettings,
  useManagerLeaveNotices,
  useMarkManagerLeaveNoticeRead,
  usePendingLeave,
  useUpdateLeaveSettings,
} from '@/api/hr'
import type { LeaveEmployee } from '@/components/hr/LeaveBookingSheet'
import { LeaveLoadState } from '@/components/hr/LeaveLoadState'
import { LeaveMinutesSummary } from '@/components/hr/LeaveMinutesSummary'
import { LeavePendingDetails } from '@/components/hr/LeavePendingDetails'
import type { EmployeeRemainingLeave } from '@/components/hr/TeamLeaveRest'
import { type PendingLeaveContext, usePendingLeaveContext } from '@/components/hr/usePendingLeaveContext'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { canManageHr } from '@/features/actions/action-role-predicates'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createHrLeaveApproveAction,
  createHrLeaveNoticeDismissAction,
  createHrLeaveRejectAction,
  type HrLeaveDecisionContext,
  type HrLeaveDecisionRecord,
} from '@/features/actions/hr-leave-decision-actions'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'

type LeavePendingRequestsProps = {
  /** Average workday minutes per employee (days instead of minutes). */
  averageWorkdayMinutes: (employeeId: string) => number
  /** Current remaining leave per employee; unknown without figures. */
  remainingLeave: (employeeId: string) => EmployeeRemainingLeave | undefined
  timezone: string
  /** True until the employee list (source of the remaining leave) has settled. */
  employeesLoading: boolean
  /** Shows the given date in the team calendar. */
  onShowPeriod: (startOn: string) => void
}

type LeavePendingSectionProps = Pick<LeavePendingRequestsProps, 'timezone' | 'employeesLoading' | 'onShowPeriod'> & {
  employees: readonly Pick<LeaveEmployee, 'id' | 'averageWorkdayMinutes' | 'remainingLeave'>[]
}

/** The approval section for managers only; other roles never load the open requests. */
export function LeavePendingSection({ employees, ...props }: LeavePendingSectionProps) {
  const access = useAccess()
  if (!canManageHr(access)) return null
  const find = (employeeId: string) => employees.find((employee) => employee.id === employeeId)
  return (
    <LeavePendingRequests
      {...props}
      averageWorkdayMinutes={(employeeId) => find(employeeId)?.averageWorkdayMinutes ?? 0}
      remainingLeave={(employeeId) => find(employeeId)?.remainingLeave}
    />
  )
}

function toRecord(request: LeaveRequest): HrLeaveDecisionRecord {
  return {
    id: request.id,
    summary: `${request.employee?.name ?? ''}, ${formatIsoDateOnly(request.startOn)}–${formatIsoDateOnly(request.endOn)}`,
    open: request.status === 'REQUESTED',
  }
}

function PendingRow({
  request,
  avgMinutes,
  remaining,
  facts,
  onShowPeriod,
  context,
  actions,
}: {
  request: LeaveRequest
  avgMinutes: number
  remaining: EmployeeRemainingLeave | undefined
  facts: PendingLeaveContext
  onShowPeriod: (startOn: string) => void
  context: HrLeaveDecisionContext
  actions: ReturnType<typeof useDecisionActions>
}) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const record = toRecord(request)
  const period = `${formatIsoDateOnly(request.startOn)}–${formatIsoDateOnly(request.endOn)}`
  return (
    <li
      data-testid={`leave-pending-${request.id}`}
      data-table-row='true'
      data-row-id={request.id}
      className='flex flex-wrap items-center justify-between gap-3 rounded-md border p-3'
    >
      <div className='min-w-0 grow basis-64 space-y-0.5'>
        <p className='truncate text-sm font-medium'>{request.employee?.name}</p>
        <p className='text-sm text-muted-foreground'>
          <button
            type='button'
            data-action-exempt='ui-state'
            className='inline-flex min-h-11 items-center text-foreground underline underline-offset-4'
            aria-label={t('leave.pending.showInCalendar', { period })}
            onClick={() => onShowPeriod(request.startOn)}
          >
            {period}
          </button>
          {' · '}
          <LeaveMinutesSummary minutes={request.minutesCharged ?? 0} avgMinutesPerWorkday={avgMinutes} />
        </p>
        {request.note ? <p className='truncate text-sm text-muted-foreground'>{request.note}</p> : null}
        <LeavePendingDetails request={request} context={facts} remaining={remaining} avgMinutes={avgMinutes} />
      </div>
      <div className='flex gap-2 max-sm:w-full max-sm:[&_button]:min-h-11 max-sm:[&_button]:flex-1'>
        <RegistryActionButton action={actions.approve} record={record} runContext={context} access={access} size='sm' showIcon={false} />
        <RegistryActionButton action={actions.reject} record={record} runContext={context} access={access} size='sm' variant='outline' showIcon={false} />
      </div>
    </li>
  )
}

function useDecisionActions() {
  const { t } = useTranslation('hr')
  return useMemo(() => ({ approve: createHrLeaveApproveAction(t), reject: createHrLeaveRejectAction(t) }), [t])
}

function ManagerCancelledRow({
  notice,
  isPending,
  dismissAction,
  runContext,
  access,
}: {
  notice: LeaveNotice
  isPending: boolean
  dismissAction: ReturnType<typeof createHrLeaveNoticeDismissAction>
  runContext: { onDismiss: (id: string) => void }
  access: ReturnType<typeof useAccess>
}) {
  const { t } = useTranslation('hr')
  return (
    <li
      data-testid={`leave-manager-notice-${notice.id}`}
      className='flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 p-3'
    >
      <div className='min-w-0 space-y-0.5'>
        <p className='truncate text-sm font-medium'>{notice.employeeName}</p>
        <p className='text-sm text-muted-foreground'>
          {formatIsoDateOnly(notice.startOn)}–{formatIsoDateOnly(notice.endOn)}
        </p>
        {notice.reason ? (
          <p className='truncate text-sm text-muted-foreground'>
            {t('leave.notices.reason', { reason: notice.reason })}
          </p>
        ) : null}
      </div>
      <RegistryActionButton
        action={dismissAction}
        record={{ id: notice.id }}
        runContext={runContext}
        access={access}
        variant='outline'
        size='sm'
        className='max-sm:min-h-11 max-sm:w-full'
        disabled={isPending}
        showIcon={false}
      />
    </li>
  )
}

function LeaveApprovalToggle() {
  const { t } = useTranslation('hr')
  const settingsQuery = useLeaveSettings(true)
  const updateSettings = useUpdateLeaveSettings()

  const toggle = async (next: boolean) => {
    try {
      await updateSettings.mutateAsync({ requiresApproval: next })
    } catch (error) {
      toast.error(getErrorMessage(error, t('leave.pending.settingFailed')))
    }
  }

  return (
    <div className='flex min-h-11 items-center gap-2'>
      <Checkbox
        id='leave-requires-approval'
        checked={settingsQuery.data?.requiresApproval ?? false}
        disabled={settingsQuery.isLoading || updateSettings.isPending}
        onCheckedChange={(value) => void toggle(value === true)}
      />
      <Label htmlFor='leave-requires-approval' className='cursor-pointer'>{t('leave.pending.requireApproval')}</Label>
    </div>
  )
}

type LeavePendingListProps = LeavePendingRequestsProps & {
  pending: LeaveRequest[]
  context: HrLeaveDecisionContext
  actions: ReturnType<typeof useDecisionActions>
}

function LeavePendingRows({ pending, timezone, employeesLoading, averageWorkdayMinutes, remainingLeave, ...rowProps }: LeavePendingListProps) {
  const facts = usePendingLeaveContext(pending, timezone, employeesLoading)
  return (
    <ul className='space-y-2'>
      {pending.map((request) => (
        <PendingRow
          key={request.id}
          request={request}
          avgMinutes={averageWorkdayMinutes(request.employeeId)}
          remaining={remainingLeave(request.employeeId)}
          facts={facts}
          {...rowProps}
        />
      ))}
    </ul>
  )
}

function LeavePendingList(props: LeavePendingListProps) {
  const { t } = useTranslation('hr')
  const count = props.pending.length
  if (count === 0) return null

  return (
    <div className='space-y-3' data-testid='leave-pending-list'>
      <div>
        <h3 className='text-lg font-semibold'>{t('leave.pending.title', { count })}</h3>
        <SiteScopeNote href={APP_ROUTE_PATHS.hrLeave} />
      </div>
      <LeavePendingRows {...props} />
    </div>
  )
}

function LeaveManagerNoticesList() {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const noticesQuery = useManagerLeaveNotices(true)
  const markNoticeRead = useMarkManagerLeaveNoticeRead()
  const notices = useMemo(() => noticesQuery.data ?? [], [noticesQuery.data])
  const dismissAction = useMemo(() => createHrLeaveNoticeDismissAction(t), [t])
  const dismissDefinitions = useMemo(() => [dismissAction], [dismissAction])
  const dismissNotice = useCallback(
    (id: string) => {
      markNoticeRead.mutate(id, {
        onError: (error) => {
          toast.error(getErrorMessage(error, t('leave.notices.markReadFailed')))
        },
      })
    },
    [markNoticeRead, t],
  )
  const runContext = useMemo(() => ({ onDismiss: dismissNotice }), [dismissNotice])
  const noticeRecords = useMemo(() => notices.map((notice) => ({ id: notice.id })), [notices])
  usePublishMountedRecordActions(
    'hr_leave',
    noticeRecords,
    dismissDefinitions,
    runContext,
    access,
    t('leave.notices.sectionAria'),
  )

  if (notices.length === 0) return null

  return (
    <div className='space-y-3' data-testid='leave-manager-notices'>
      <h3 className='text-lg font-semibold'>
        {t('leave.notices.cancelledByEmployeeTitle', { count: notices.length })}
      </h3>
      <ul className='space-y-2'>
        {notices.map((notice) => (
          <ManagerCancelledRow
            key={notice.id}
            notice={notice}
            isPending={markNoticeRead.isPending}
            dismissAction={dismissAction}
            runContext={runContext}
            access={access}
          />
        ))}
      </ul>
    </div>
  )
}

/**
 * Manager section: the tenant setting "Urlaub braucht Freigabe" and, only while requests are open, "N offene Anträge"
 * with approve/reject (registry actions, also in Cmd+K), plus unread employee cancellations of approved leave.
 */
export function LeavePendingRequests(props: LeavePendingRequestsProps) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const pendingQuery = usePendingLeave(true)
  const decide = useDecideLeave()
  const actions = useDecisionActions()
  const pending = useMemo(() => pendingQuery.data ?? [], [pendingQuery.data])

  const run = useCallback(async (input: Parameters<typeof decide.mutateAsync>[0], success: string) => {
    try {
      await decide.mutateAsync(input)
      toast.success(success)
    } catch (error) {
      toast.error(getErrorMessage(error, t('leave.pending.decideFailed')))
    }
  }, [decide, t])

  const context = useMemo<HrLeaveDecisionContext>(
    () => ({
      onApprove: (id) => void run({ id, decision: 'approve' }, t('leave.pending.approved')),
      onReject: (id, reason) => void run({ id, decision: 'reject', reason }, t('leave.pending.rejected')),
    }),
    [run, t],
  )
  const records = useMemo(() => pending.map(toRecord), [pending])
  usePublishMountedRecordActions('hr_leave', records, [actions.approve, actions.reject], context, access, t('leave.pending.palette'))

  return (
    <section className='space-y-4' aria-label={t('leave.pending.sectionLabel')} data-testid='leave-pending-section'>
      <LeaveApprovalToggle />
      <LeaveLoadState area='pending' queries={[pendingQuery]} />
      <LeavePendingList
        {...props}
        pending={pending}
        context={context}
        actions={actions}
      />
      <LeaveManagerNoticesList />
    </section>
  )
}
