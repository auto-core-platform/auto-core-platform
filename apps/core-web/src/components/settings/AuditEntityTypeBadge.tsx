import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { Badge } from '@/components/ui/badge'

export function AuditEntityTypeBadge({ entityType, className }: { entityType: string; className: string }) {
  const { t } = useInspectionTranslation('settings')
  return (
    <Badge variant="outline" className={className}>
      {t(`auditLogs.entityTypes.${entityType}`, { defaultValue: entityType })}
    </Badge>
  )
}
