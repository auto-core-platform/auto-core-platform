import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useMarkTriageSeen, type AgentSupervisionTriageItem } from '@/api/agent-supervision-triage'
import { createTriageSeenAction } from '@/features/actions/agent-supervision-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { getErrorMessage } from '@/lib/error-utils'
import { triageHintLabel } from './triage-hint'

const NO_HINTS: readonly AgentSupervisionTriageItem[] = []

/** Definition, record and run context of "seen" for these hints; agent proposals are decided instead. */
export function useTriageSeen(items: readonly AgentSupervisionTriageItem[]) {
  const { t } = useTranslation('agent')
  const access = useActionAccess()
  const mutation = useMarkTriageSeen()
  const definitions = useMemo(() => [createTriageSeenAction(t)], [t])
  const record = useMemo(
    () => ({
      id: 'supervision-hints',
      hints: items
        .filter((item) => item.kind !== 'PENDING_APPROVAL')
        .map((item) => ({ key: item.entity_id, label: triageHintLabel(t, item) })),
    }),
    [items, t],
  )
  const markSeen = useStableRun((entityId: string) => {
    const item = items.find((candidate) => candidate.entity_id === entityId)
    if (!item || item.kind === 'PENDING_APPROVAL') return
    mutation.mutate(
      { kind: item.kind, entity_id: item.entity_id },
      { onError: (error: unknown) => toast.error(getErrorMessage(error, t('approvals.seen.failed'))) },
    )
  })
  const runContext = useMemo(() => ({ markSeen }), [markSeen])
  return { definitions, record, runContext, access, isPending: mutation.isPending }
}

/** Cmd+K entries "Mark hint as seen", one child per hint in the open inbox. */
export function useTriageSeenPalette(items: readonly AgentSupervisionTriageItem[], inboxOpen: boolean) {
  const { definitions, record, runContext, access } = useTriageSeen(inboxOpen ? items : NO_HINTS)
  usePublishPageActions(definitions, record, runContext, access)
}
