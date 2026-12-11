import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import type { AuditLog } from '@/api/audit'

export function AuditEntityTypeBadge({ entityType, className }: { entityType: string; className: string }) {
  const { t } = useTranslation('settings')
  return (
    <Badge variant="outline" className={className}>
      {t(`auditLogs.entityTypes.${entityType}`, { defaultValue: entityType })}
    </Badge>
  )
}

export function AuditEntityIdCell({ log }: { log: Pick<AuditLog, 'entityId' | 'entityLabel'> }) {
  return (
    <div className="max-w-[160px]">
      {log.entityLabel && (
        <span className="block truncate text-xs font-medium text-foreground" title={log.entityLabel}>
          {log.entityLabel}
        </span>
      )}
      <span className="font-mono text-xs text-muted-foreground truncate block" title={log.entityId}>
        {log.entityId}
      </span>
    </div>
  )
}
