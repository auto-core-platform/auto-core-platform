import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { auditHistoryTarget, type AuditHistoryRecord } from '@/features/actions/audit-history-action'
import { useAuditHistoryAction } from './use-audit-history-action'

/**
 * "Änderungsverlauf" on a record's detail page: opens the audit log filtered to this record.
 * Without the right nothing renders.
 */
export function AuditHistoryLink({ record, id }: { record: AuditHistoryRecord; id: string }) {
  const { action, access } = useAuditHistoryAction(record, id)

  if (!action.isAllowed(access)) return null
  const Icon = action.icon
  return (
    <Button variant="outline" className="min-h-11 max-sm:flex-1" asChild>
      <Link to={auditHistoryTarget(record, id)} data-testid="audit-history-link" data-action-id={action.id}>
        {Icon ? <Icon className="mr-2 h-4 w-4" aria-hidden /> : null}
        {action.label}
      </Link>
    </Button>
  )
}
