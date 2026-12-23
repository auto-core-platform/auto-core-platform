import type { TFunction } from 'i18next'
import { Check } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionChild, type EntityActionDefinition } from './entity-action'
import { lineRemoveChildId } from './page-control-actions'

/** The supervision hints on screen that can be marked as seen. */
export type TriageSeenRecord = { id: string; hints: { key: string; label: string }[] }

export type TriageSeenContext = { markSeen: (entityId: string) => void }

export const triageSeenChildId = (entityId: string) =>
  lineRemoveChildId(ENTITY_ACTION_IDS.agentSupervisionMarkSeen, entityId)

/** `agentSupervision.markSeen`: the same definition drives the card button and Cmd+K. */
export function createTriageSeenAction(
  t: TFunction<'agent'>,
): EntityActionDefinition<TriageSeenRecord, TriageSeenContext> {
  return {
    id: ENTITY_ACTION_IDS.agentSupervisionMarkSeen,
    kind: 'run',
    label: t('approvals.seen.action'),
    icon: Check,
    isAllowed: (access) => can(access, 'agent.supervision.read'),
    isEnabled: (record) => record.hints.length > 0,
    children: (record): EntityActionChild<TriageSeenRecord, TriageSeenContext>[] =>
      record.hints.map((hint) => ({
        id: triageSeenChildId(hint.key),
        label: hint.label,
        icon: Check,
        run: (_record: TriageSeenRecord, context: TriageSeenContext) => context.markSeen(hint.key),
      })),
    run: () => undefined,
  }
}
