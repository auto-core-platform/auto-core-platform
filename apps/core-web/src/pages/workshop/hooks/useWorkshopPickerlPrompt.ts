import { useEffect, useRef, useState } from 'react'
import { useAccess } from '@/access/use-access'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { useVehicleInspectionRecords } from '@/api/vehicle-inspection-records'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { formatLocalDateInput } from '@/components/vehicles/RecordPickerlDialog'
import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import { PICKERL_TASK_TITLE } from '@/features/workshop/pickerl.constants'

/**
 * Offers the Pickerl recording dialog: when the §57a task is completed here, or once per completed task when
 * an authorized user opens an order whose vehicle has no inspection record from after the completion.
 */
export function useWorkshopPickerlPrompt(order: WorkshopOrder, tasks: WorkshopTask[]) {
  const sessionQuery = useAuthSession()
  const access = useAccess()
  const pickerlAvailable = selectEffectiveCapabilities(sessionQuery.data)?.pickerl57a === true
  const inspectionRecordsQuery = useVehicleInspectionRecords(order.vehicle.id, pickerlAvailable)
  const [open, setOpen] = useState(false)
  const [inspectedOn, setInspectedOn] = useState<string>()
  const promptedTaskIds = useRef(new Set<string>())

  const canManagePickerl = pickerlAvailable && canRecordVehicleInspection(access)
  const completedPickerlTask = tasks.find(
    (task) => task.title === PICKERL_TASK_TITLE && task.status === 'DONE',
  )

  const offerRecording = () => {
    if (!canManagePickerl) return
    setInspectedOn(formatLocalDateInput(new Date()))
    setOpen(true)
  }

  useEffect(() => {
    if (
      !completedPickerlTask ||
      !canManagePickerl ||
      inspectionRecordsQuery.isLoading ||
      promptedTaskIds.current.has(completedPickerlTask.id)
    )
      return

    // AUT-1808: a record captured for this very task (e.g. from the Pickerl list) is already the answer.
    if (inspectionRecordsQuery.data?.some((record) => record.workshop_task_id === completedPickerlTask.id)) return

    const completedAt = Date.parse(completedPickerlTask.updatedAt ?? '')
    const hasRecordForCompletedTask = inspectionRecordsQuery.data?.some(
      (record) =>
        Number.isFinite(completedAt) &&
        Date.parse(record.createdAt) >= completedAt,
    )
    if (hasRecordForCompletedTask) return

    promptedTaskIds.current.add(completedPickerlTask.id)
    setInspectedOn(formatLocalDateInput(new Date()))
    setOpen(true)
  }, [
    canManagePickerl,
    completedPickerlTask,
    inspectionRecordsQuery.data,
    inspectionRecordsQuery.isLoading,
  ])

  return {
    canManagePickerl,
    offerRecording,
    dialogProps: { open: open && canManagePickerl, initialInspectedOn: inspectedOn, workshopTaskId: completedPickerlTask?.id, onOpenChange: setOpen },
  }
}
