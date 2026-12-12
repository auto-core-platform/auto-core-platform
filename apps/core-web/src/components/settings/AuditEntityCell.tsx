import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { AuditLog } from '@/api/audit'
import { auditEntityHref, auditEntityLabel } from './audit-entity-target'

const SHORT_ID_LENGTH = 8

/** Audit row object: readable name linked to the record; deleted records show the name without a link. */
export function AuditEntityCell({ log }: { log: AuditLog }) {
  const { t } = useTranslation('settings')
  const label = auditEntityLabel(log)
  const href = auditEntityHref(log)
  // A DELETE row already carries the status badge; only the other rows of a deleted record need the marker.
  const deletedMarker = log.entityDeleted === true && log.action !== 'DELETE'
  const text = label || log.entityId
  return (
    <div className="flex min-w-0 max-w-[200px] flex-col" data-testid="audit-entity-cell">
      {href ? (
        <Link
          to={href}
          className="inline-flex min-h-11 items-center truncate text-xs font-medium text-primary hover:underline"
          title={log.entityId}
          onClick={(event) => event.stopPropagation()}
        >
          {text}
        </Link>
      ) : (
        <span className="truncate text-xs font-medium text-foreground" title={log.entityId}>
          {text}
          {deletedMarker ? ` (${t('auditLogs.entityDeleted')})` : ''}
        </span>
      )}
      {label ? (
        <span className="truncate font-mono text-xs text-muted-foreground" title={log.entityId}>
          {log.entityId.slice(0, SHORT_ID_LENGTH)}
        </span>
      ) : null}
    </div>
  )
}
