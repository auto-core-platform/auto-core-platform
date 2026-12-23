import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAssignBoard, useWorkshopResources } from '@/api/workshop'
import { runAssignWorkshopOrderMechanic } from '@/features/actions/work-order-row-actions'
import type { PlannerMoveMechanicConflict } from '@/features/workshop/planner/planner-mechanic-check'
import { PlannerMoveMechanicDialog } from './PlannerMoveMechanicDialog'
import { PlannerMechanicContext } from './planner-mechanic-context'
import { buildContextMechanicOptions, useCanAssignPlannerMechanic } from './planner-mechanic-options'

type Props = {
  conflict: PlannerMoveMechanicConflict | null
  performReschedule: (
    orderId: string,
    bayId: string,
    startIso: string,
    durationMs: number,
    seen?: PlannerMoveMechanicConflict['seen'],
  ) => Promise<boolean>
  onClose: () => void
}

/** Resolves a drop on an absent or double-booked mechanic: other mechanic, none, or move anyway. */
export function PlannerMoveMechanicPrompt({ conflict, performReschedule, onClose }: Props) {
  const { t } = useTranslation('workshop')
  const context = React.useContext(PlannerMechanicContext)
  const assignBoard = useAssignBoard()
  const { data: resources } = useWorkshopResources()
  const canAssign = useCanAssignPlannerMechanic(conflict?.status)
  const options = canAssign && conflict && context
    ? buildContextMechanicOptions(resources, context, conflict.date, {
        startAt: conflict.startIso,
        endAt: new Date(Date.parse(conflict.startIso) + conflict.durationMs).toISOString(),
      })
    : []

  const move = (mechanicId: string | null) => {
    if (!conflict) return
    const moved = performReschedule(conflict.orderId, conflict.bayId, conflict.startIso, conflict.durationMs, conflict.seen)
    if (canAssign && mechanicId !== conflict.mechanicId) {
      // Only change the mechanic once the move went through.
      void moved.then((ok) => (ok ? runAssignWorkshopOrderMechanic(
        conflict.orderId,
        mechanicId,
        conflict.mechanicId,
        assignBoard.mutateAsync,
        t,
        { to: options.find((option) => option.id === mechanicId)?.name ?? null },
      ) : undefined))
    }
    onClose()
  }

  return (
    <PlannerMoveMechanicDialog
      conflict={conflict}
      mechanicName={conflict?.mechanicName ?? ''}
      options={options}
      canAssign={canAssign}
      onChangeMechanic={move}
      onWithoutMechanic={() => move(null)}
      onAnyway={() => move(conflict?.mechanicId ?? null)}
      onCancel={onClose}
    />
  )
}
