import type { TFunction } from 'i18next'
import type { BoardAssignmentTarget, BoardOrder, WorkshopResourcesResponse } from '@/api/workshop'
import { formatNumber } from '@/lib/format/display'
import { computeBoardLoad, mechanicLoadOrders } from './workshop-board-load'
import { boardPresenceText, isBoardPresenceAbsent } from './workshop-board-presence'

type Mechanic = WorkshopResourcesResponse['mechanics'][number]

/** Free hours on the board day: target hours minus the hours already planned; null without a target. */
function freeHoursText(t: TFunction<'workshop'>, mechanic: Mechanic, orders: BoardOrder[]): string | null {
  const load = computeBoardLoad(mechanicLoadOrders(orders, mechanic.id), mechanic.targetHoursOnDay)
  if (load.targetHours === null) return null
  const free = Math.max(0, load.targetHours - load.plannedHours)
  return t('board.load.free', { hours: formatNumber(free, { maximumFractionDigits: 1 }) })
}

/** Absence, then free hours. Someone on leave has no free hours to offer. */
function mechanicDetail(t: TFunction<'workshop'>, mechanic: Mechanic, orders: BoardOrder[]): string | undefined {
  const absence = isBoardPresenceAbsent(mechanic) ? boardPresenceText(t, mechanic) : null
  const free = mechanic.presenceStatus === 'ON_LEAVE' ? null : freeHoursText(t, mechanic, orders)
  return [absence, free].filter(Boolean).join(' · ') || undefined
}

/** Assign-menu entries with absence and free hours per mechanic; present mechanics come first. */
export function withMechanicAvailability(
  t: TFunction<'workshop'>,
  targets: BoardAssignmentTarget[],
  mechanics: Mechanic[],
  orders: BoardOrder[],
): BoardAssignmentTarget[] {
  const byId = new Map(mechanics.map((mechanic) => [mechanic.id, mechanic]))
  const rank = (target: BoardAssignmentTarget) => Number(isBoardPresenceAbsent(byId.get(target.id)))
  return targets
    .map((target) => {
      const mechanic = target.kind === 'mechanic' ? byId.get(target.id) : undefined
      return mechanic ? { ...target, detail: mechanicDetail(t, mechanic, orders) } : target
    })
    .sort((a, b) => rank(a) - rank(b))
}
