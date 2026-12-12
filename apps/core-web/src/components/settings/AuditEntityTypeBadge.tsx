import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'

export function AuditEntityTypeBadge({ entityType, className }: { entityType: string; className: string }) {
  const { t } = useTranslation('settings')
  return (
    <Badge variant="outline" className={className}>
      {t(`auditLogs.entityTypes.${entityType}`, { defaultValue: entityType })}
    </Badge>
  )
}
