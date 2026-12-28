import { Users } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type BoardReassignRecord = { id: string }
export type BoardReassignContext = { open: () => void }

/** "N Aufträge umverteilen" of one absent mechanic: the column button and its Cmd+K entry (AUT-3753). */
export function createBoardReassignAction(
  label: string,
  paletteLabel: string,
  mechanicId?: string,
): EntityActionDefinition<BoardReassignRecord, BoardReassignContext> {
  return {
    // One child id per absent column, so Cmd+K lists every mechanic.
    id: mechanicId
      ? `${ENTITY_ACTION_IDS.workshopBoardReassign}.${mechanicId.replace(/[^a-zA-Z0-9]/g, '')}`
      : ENTITY_ACTION_IDS.workshopBoardReassign,
    kind: 'run',
    label,
    paletteLabel,
    icon: Users,
    isAllowed: (access) => can(access, 'workshop.board.assign'),
    isEnabled: () => true,
    run: (_record, { open }) => open(),
  }
}
