import type { AuditHistoryRecord } from '@/features/actions/audit-history-action'
import { menuEntry } from '@/components/document/DocumentMoreMenu'
import type { PageAction } from '@/components/page/page-actions'
import { useAuditHistoryAction } from './use-audit-history-action'

/** "Änderungsverlauf" as a step of a record page; the hook already offers it in Cmd+K. */
export function useAuditHistoryStep(record: AuditHistoryRecord, id: string): PageAction[] {
  const { action, target, context, access } = useAuditHistoryAction(record, id)
  return menuEntry(action, target, context, access).map((entry) => ({ ...entry, place: 'more' }))
}
