import { useTranslation } from 'react-i18next'
import { useAuditIntegrity } from '@/api/audit-integrity'
import { InfoHint } from '@/components/ui/info-hint'
import { cn } from '@/lib/utils'
import { auditIntegrityView } from './audit-integrity-view'
import { formatAuditTimestamp } from './audit-log-display'

/** Result of the last integrity check and the retention period of the audit log (AUT-2197). */
export function AuditIntegrityStatus({ timezone }: { timezone: string }) {
  const { t } = useTranslation('settings')
  const { data, isError } = useAuditIntegrity()
  const { state, Icon, iconClass } = auditIntegrityView(data, isError)
  const broken = state === 'BROKEN'
  const messages = {
    error: t('auditLogs.integrity.unavailable'),
    BROKEN: t('auditLogs.integrity.broken', { index: data?.firstBrokenIndex ?? 0 }),
    OK: t('auditLogs.integrity.ok', { count: data?.checkedEntries ?? 0 }),
    loading: t('auditLogs.integrity.checking'),
  }

  return (
    <section
      aria-label={t('auditLogs.integrity.title')}
      data-testid="audit-integrity"
      data-status={state}
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-3 py-2 text-sm',
        broken ? 'border-destructive text-destructive' : 'border-border bg-muted/30 text-foreground',
      )}
    >
      <Icon className={cn('h-4 w-4 shrink-0', iconClass)} aria-hidden />
      <span role={broken ? 'alert' : 'status'} className="font-medium">
        {messages[state]}
      </span>
      {!isError && data?.checkedAt && (
        <span className="text-xs text-muted-foreground">
          {t('auditLogs.integrity.checkedAt', { time: formatAuditTimestamp(data.checkedAt, timezone) })}
        </span>
      )}
      <span className="text-xs text-muted-foreground">
        {t('auditLogs.integrity.retention', { years: data?.retentionYears ?? 7 })}
      </span>
      <InfoHint label={t('auditLogs.integrity.hintLabel')}>{t('auditLogs.integrity.info')}</InfoHint>
    </section>
  )
}
