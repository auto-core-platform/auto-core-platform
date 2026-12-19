import { ListPlus } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** One finding's proposed lines (`proposalId`), or all open findings of the order (`null`, from Cmd+K). */
export type MechanicFindingAdoptRecord = { proposalId: string | null; adoptable: boolean }

export type MechanicFindingAdoptContext = { adopt: (proposalId: string | null) => void | Promise<void> }

/** `workshopFinding.adoptLines`: copy the proposed lines of a mechanic finding into its task; the same definition drives the button and Cmd+K. */
export function createMechanicFindingAdoptAction(
  label: string,
): EntityActionDefinition<MechanicFindingAdoptRecord, MechanicFindingAdoptContext> {
  return {
    id: ENTITY_ACTION_IDS.workshopFindingAdoptLines,
    kind: 'run',
    label,
    icon: ListPlus,
    isAllowed: (access) => can(access, 'workshop.task.lines.edit'),
    isEnabled: (record) => record.adoptable,
    whenUnavailable: 'disable',
    run: (record, context) => context.adopt(record.proposalId),
  }
}
