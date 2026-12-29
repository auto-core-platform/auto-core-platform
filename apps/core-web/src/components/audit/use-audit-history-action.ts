import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { createAuditHistoryAction, type AuditHistoryRecord } from '@/features/actions/audit-history-action'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'

/** "Änderungsverlauf" of a record, published to Cmd+K while the page is open. The registry gates it with `audit.read`. */
export function useAuditHistoryAction(record: AuditHistoryRecord, id: string) {
  const { t } = useTranslation('common')
  const access = useAccess()
  const navigate = useNavigate()
  const label = t('actions.auditHistory')
  const action = useMemo(() => createAuditHistoryAction(record, label), [record, label])
  const target = useMemo(() => ({ id }), [id])
  const definitions = useMemo(() => [action], [action])
  const context = useMemo(() => ({ navigate }), [navigate])
  usePublishCurrentRecordActions(record, target, definitions, context, access, '')
  return { action, target, context, access }
}
