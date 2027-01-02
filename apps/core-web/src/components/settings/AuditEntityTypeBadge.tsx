import { useInspectionTranslation } from '@/hooks/useInspectionWording'
import { Badge } from '@/components/ui/badge'

export function AuditEntityTypeBadge({ entityType, className }: { entityType: string; className: string }) {
  const { t } = useInspectionTranslation('settings')
  return (
    <Badge variant="outline" className={className}>
      {t(`auditLogs.entityTypes.${entityType}`, { defaultValue: entityType })}
    </Badge>
  )
}
