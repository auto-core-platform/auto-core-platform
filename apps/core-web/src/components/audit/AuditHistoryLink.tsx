import { History } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { auditHistoryHref } from '@/components/settings/audit-entity-target'
import { Button } from '@/components/ui/button'

/** "Änderungsverlauf" on a record's detail page: opens the audit log filtered to this record. Renders nothing without `audit.read`. */
export function AuditHistoryLink({ entityType, entityId }: { entityType: string; entityId: string }) {
  const { t } = useTranslation('common')
  const access = useAccess()
  if (!can(access, 'audit.read')) return null
  return (
    <Button variant="outline" className="min-h-11 max-sm:flex-1" asChild>
      <Link to={auditHistoryHref(entityType, entityId)} data-testid="audit-history-link">
        <History className="mr-2 h-4 w-4" aria-hidden />
        {t('actions.auditHistory')}
      </Link>
    </Button>
  )
}
