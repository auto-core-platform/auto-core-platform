import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import {
  auditHistoryTarget,
  createAuditHistoryAction,
  type AuditHistoryRecord,
} from '@/features/actions/audit-history-action'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'

/**
 * "Änderungsverlauf" on a record's detail page: opens the audit log filtered to this record.
 * The registry action gates it with `audit.read` and publishes it to Cmd+K; without the right nothing renders.
 */
export function AuditHistoryLink({ record, id }: { record: AuditHistoryRecord; id: string }) {
  const { t } = useTranslation('common')
  const access = useAccess()
  const navigate = useNavigate()
  const label = t('actions.auditHistory')
  const action = useMemo(() => createAuditHistoryAction(record, label), [record, label])
  const target = useMemo(() => ({ id }), [id])
  const definitions = useMemo(() => [action], [action])
  const context = useMemo(() => ({ navigate }), [navigate])
  usePublishCurrentRecordActions(record, target, definitions, context, access, '')

  if (!action.isAllowed(access)) return null
  const Icon = action.icon
  return (
    <Button variant="outline" className="min-h-11 max-sm:flex-1" asChild>
      <Link to={auditHistoryTarget(record, id)} data-testid="audit-history-link" data-action-id={action.id}>
        {Icon ? <Icon className="mr-2 h-4 w-4" aria-hidden /> : null}
        {label}
      </Link>
    </Button>
  )
}
