import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuthSession } from '@/api/auth-session'
import { useResumeWaitingTasks } from '@/api/workshop-waiting-tasks'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderEstimateActions,
  type WorkOrderEstimateActionContext,
  type WorkOrderEstimateActionRecord,
} from '@/features/actions/work-order-estimate-actions'
import { isWorkshopEstimateOrderOpen } from '@/features/workshop/workshop-estimate-permissions'
import { getErrorMessage } from '@/lib/error-utils'

export interface ResumeWaitingTasksPanelProps {
  orderId: string
  /** Tasks in WAITING_CUSTOMER. The panel is hidden when none waits. */
  waitingCount: number
  orderStatus: string
}

/**
 * Advisor action "Resume waiting tasks" (AUT-355, ADR-0025 §9). An approval never resumes a task by itself, so the
 * advisor decides here when the work continues. The backend checks the role and the open-order rule as well.
 */
export function ResumeWaitingTasksPanel({ orderId, waitingCount, orderStatus }: ResumeWaitingTasksPanelProps) {
  const { t } = useTranslation('workshop')
  const resume = useResumeWaitingTasks()
  const role = useAuthSession()?.data?.activeRole
  const navigate = useNavigate()

  const resumeAction = useMemo(() => {
    const actions = createWorkOrderEstimateActions(t)
    const found = actions.find((action) => action.id === ENTITY_ACTION_IDS.workOrderResumeWaitingTasks)
    if (!found) throw new Error('Missing workOrder.resumeWaitingTasks action definition')
    return found
  }, [t])

  const actionRecord = useMemo<WorkOrderEstimateActionRecord>(
    () => ({
      orderId,
      orderStatus,
      isLocked: false,
      estimate: null,
      waitingCustomerTaskCount: waitingCount,
    }),
    [orderId, orderStatus, waitingCount],
  )

  const handleResume = useCallback(async () => {
    try {
      const result = await resume.mutateAsync(orderId)
      toast.success(t('resumeWaitingTasks.success', { count: result.resumed_task_ids.length }))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('resumeWaitingTasks.error')))
    }
  }, [orderId, resume, t])

  const runContext = useMemo<WorkOrderEstimateActionContext>(
    () => ({
      navigate,
      page: {
        resumeWaitingTasks: () => {
          void handleResume()
        },
      },
    }),
    [handleResume, navigate],
  )

  useRegistryActionParam([resumeAction], actionRecord, runContext, role)

  if (
    waitingCount === 0 ||
    !isWorkshopEstimateOrderOpen(orderStatus) ||
    !resumeAction.isAllowedForRole(role)
  ) {
    return null
  }

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-info/30 bg-info/10 p-4"
      data-testid="resume-waiting-tasks-panel"
    >
      <p className="text-sm text-info">
        {t('resumeWaitingTasks.description', { count: waitingCount })}
      </p>
      <RegistryActionButton
        action={resumeAction}
        record={actionRecord}
        runContext={runContext}
        role={role}
        size="sm"
        variant="default"
        loading={resume.isPending}
      />
    </div>
  )
}
