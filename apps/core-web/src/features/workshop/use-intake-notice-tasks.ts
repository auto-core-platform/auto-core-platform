import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { addNoticeTask, useVehicleNotices, vehicleNoticeKeys, type VehicleNotice } from '@/api/vehicle-notices'
import { workshopKeys } from '@/api/workshop'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { getErrorMessage } from '@/lib/error-utils'
import { selectIntakeNotices, selectNoticeTargets } from '@/pages/vehicles/vehicle-notice-model'

export type IntakeNoticeSelection = {
  /** Campaigns and recalls that can become a task; empty for roles without access to the endpoint. */
  candidateIds: ReadonlySet<string>
  isChecked: (noticeId: string) => boolean
  onToggle: (noticeId: string) => void
}

/** Recalls are safety relevant: pre-selected. Campaigns are offered unchecked. */
export function isNoticePreselected(notice: Pick<VehicleNotice, 'type'>): boolean {
  return notice.type === 'RECALL'
}

type NoticeTask = { id: string; label: string }
type TaskFailure = NoticeTask & { error: unknown }

/** Adds the preselected case when the loaded notices do not list it; a listed but planned case stays out. */
function withPreselected(targets: NoticeTask[], notices: readonly { id: string }[], preselected: NoticeTask | undefined) {
  if (!preselected || notices.some((notice) => notice.id === preselected.id)) return targets
  return [...targets, preselected]
}

async function addTasks(orderId: string, tasks: NoticeTask[]): Promise<TaskFailure[]> {
  const failures: TaskFailure[] = []
  for (const task of tasks) {
    try {
      await addNoticeTask(orderId, task.id)
    } catch (error) {
      failures.push({ ...task, error })
    }
  }
  return failures
}

/**
 * Selection of the open campaigns and recalls that become tasks together with the new order.
 * `attach(orderId)` never throws: the order exists already, so a failed task is reported by name.
 */
export function useIntakeNoticeTasks(
  vehicleId: string | undefined,
  enabled = true,
  /** A case the caller was opened for: checked by default. */
  preselected?: NoticeTask,
) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const query = useVehicleNotices(vehicleId ?? '', 'OPEN')
  const canAddTask = canOpenBackOfficeDetail(useAccess())
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [attaching, setAttaching] = useState(false)

  const notices = vehicleId && canAddTask && enabled ? selectIntakeNotices(query.data?.data ?? []) : []
  const targets = selectNoticeTargets(notices)
  const candidateIds = new Set(targets.map((target) => target.id))
  const isChecked = (noticeId: string) =>
    overrides[noticeId] ??
    (noticeId === preselected?.id ||
      isNoticePreselected(notices.find((notice) => notice.id === noticeId) ?? { type: 'WARNING' }))
  const onToggle = (noticeId: string) => setOverrides((current) => ({ ...current, [noticeId]: !isChecked(noticeId) }))
  const reset = useCallback(() => setOverrides({}), [])

  const attach = async (orderId: string): Promise<void> => {
    const offered = enabled && canAddTask ? preselected : undefined
    const chosen = withPreselected(targets, notices, offered).filter((target) => isChecked(target.id))
    if (chosen.length === 0) return
    setAttaching(true)
    const failures = await addTasks(orderId, chosen)
    setAttaching(false)
    reset()
    void queryClient.invalidateQueries({ queryKey: vehicleNoticeKeys.all })
    void queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    reportFailures(failures)
  }

  /** The case the caller was opened for keeps the server's reason; the others are reported together by name. */
  const reportFailures = (failures: TaskFailure[]) => {
    const missing = (actions: string) => t('vehicleNotices.intakeTaskFailed', { actions })
    const own = failures.find((failure) => failure.id === preselected?.id)
    if (own) toast.error(getErrorMessage(own.error, missing(own.label)))
    const others = failures.filter((failure) => failure !== own)
    if (others.length > 0) toast.error(missing(others.map((failure) => failure.label).join(', ')))
  }

  const selection: IntakeNoticeSelection = { candidateIds, isChecked, onToggle }
  return { selection, attach, reset, attaching, changed: Object.keys(overrides).length > 0 }
}

/** Wraps an order create so the checked tasks follow it; the order is returned even when a task failed. */
export function createOrderWithNoticeTasks<TPayload, TOrder extends { id: string }>(
  createOrder: (payload: TPayload) => Promise<TOrder>,
  attach: (orderId: string) => Promise<void>,
): (payload: TPayload) => Promise<TOrder> {
  return async (payload) => {
    const order = await createOrder(payload)
    await attach(order.id)
    return order
  }
}
