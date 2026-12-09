import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { addNoticeTask, useVehicleNotices, vehicleNoticeKeys, type VehicleNotice } from '@/api/vehicle-notices'
import { workshopKeys } from '@/api/workshop'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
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

/**
 * Selection of the open campaigns and recalls that become tasks together with the new order.
 * `attach(orderId)` never throws: the order exists already, so a failed task is reported by name.
 */
export function useIntakeNoticeTasks(vehicleId: string | undefined, enabled = true) {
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
    overrides[noticeId] ?? isNoticePreselected(notices.find((notice) => notice.id === noticeId) ?? { type: 'WARNING' })
  const onToggle = (noticeId: string) => setOverrides((current) => ({ ...current, [noticeId]: !isChecked(noticeId) }))
  const reset = useCallback(() => setOverrides({}), [])

  const attach = async (orderId: string): Promise<void> => {
    const chosen = targets.filter((target) => isChecked(target.id))
    if (chosen.length === 0) return
    setAttaching(true)
    const failed: string[] = []
    for (const target of chosen) {
      try {
        await addNoticeTask(orderId, target.id)
      } catch {
        failed.push(target.label)
      }
    }
    setAttaching(false)
    reset()
    void queryClient.invalidateQueries({ queryKey: vehicleNoticeKeys.all })
    void queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    if (failed.length > 0) toast.error(t('vehicleNotices.intakeTaskFailed', { actions: failed.join(', ') }))
  }

  const selection: IntakeNoticeSelection = { candidateIds, isChecked, onToggle }
  return { selection, attach, reset, attaching }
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
