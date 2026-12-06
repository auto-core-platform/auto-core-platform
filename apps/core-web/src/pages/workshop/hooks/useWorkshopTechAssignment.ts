import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAssignBoard, useWorkshopResources } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { isWorkshopTechAssignableStatus } from '@/features/actions/action-role-predicates'
import { runAssignWorkshopOrderMechanic } from '@/features/actions/work-order-row-actions'

/** Assigned technician and bay of an order, and the server-confirmed technician assignment (pending until the server answers). */
export function useWorkshopTechAssignment(order: WorkshopOrder) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const assignBoard = useAssignBoard()
  const workshopResourcesQuery = useWorkshopResources()
  const workshopResources = workshopResourcesQuery?.data

  const canAssignTech = isWorkshopTechAssignableStatus(order.status)
  const assignedTechId = order.mechanicId ?? order.mechanic_id ?? null
  // Without `workshop.board.read` the names are unknown: show a neutral placeholder, never "unassigned".
  const namesUnknown = !can(access, 'workshop.board.read')
  const unknownName = (id: string | null | undefined) => (namesUnknown && id ? t('orderHeader.notSet') : null)
  const assignedBayId = order.bayId ?? order.bay_id ?? null
  const assignedTechName =
    workshopResources?.mechanics.find((mechanic) => mechanic.id === assignedTechId)?.name ??
    unknownName(assignedTechId)
  const activeMechanics =
    workshopResources?.mechanics
      .filter((mechanic) => mechanic.isActive)
      .map((mechanic) => ({ id: mechanic.id, name: mechanic.name })) ?? []
  const assignedBayName =
    workshopResources?.bays.find((bay) => bay.id === assignedBayId)?.name ?? unknownName(assignedBayId)

  const handleAssignedTechChange = async (mechanicId: string | null) => {
    if (!canAssignTech) return
    await runAssignWorkshopOrderMechanic(
      order.id,
      mechanicId,
      assignedTechId,
      assignBoard.mutateAsync,
      t,
      { to: activeMechanics.find((mechanic) => mechanic.id === mechanicId)?.name ?? null },
    )
  }

  return {
    assignedTechId,
    assignedTechName,
    activeMechanics,
    assignedBayName,
    canAssignTech,
    /** Undefined without `workshop.board.assign`: the field then renders read-only. */
    onAssignedTechChange: can(access, 'workshop.board.assign')
      ? (mechanicId: string | null) => void handleAssignedTechChange(mechanicId)
      : undefined,
    isAssigningTech: assignBoard.isPending,
    handleAssignedTechChange,
  }
}
