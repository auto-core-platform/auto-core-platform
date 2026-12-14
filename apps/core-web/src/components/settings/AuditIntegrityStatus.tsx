import { ShieldAlert, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAuditIntegrity } from '@/api/audit-integrity'
import { InfoHint } from '@/components/ui/info-hint'
import { cn } from '@/lib/utils'
import { formatAuditTimestamp } from './audit-log-display'

/** Result of the last integrity check and the retention period of the audit log (AUT-2197). */
export function AuditIntegrityStatus({ timezone }: { timezone: string }) {
  const { t } = useTranslation('settings')
  const { data, isLoading, isError } = useAuditIntegrity()
  const broken = data?.status === 'BROKEN'

  let message = t('auditLogs.integrity.checking')
  if (isError) message = t('auditLogs.integrity.unavailable')
  else if (data && broken) message = t('auditLogs.integrity.broken', { index: data.firstBrokenIndex ?? 0 })
  else if (data) message = t('auditLogs.integrity.ok', { count: data.checkedEntries })

  return (
    <section
      aria-label={t('auditLogs.integrity.title')}
      data-testid="audit-integrity"
      data-status={isLoading ? 'loading' : isError ? 'error' : data?.status}
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-3 py-2 text-sm',
        broken ? 'border-destructive/40 bg-destructive/5 text-destructive' : 'border-border bg-muted/30 text-foreground',
      )}
    >
      {broken ? <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden /> : <ShieldCheck className="h-4 w-4 shrink-0 text-success" aria-hidden />}
      <span role={broken ? 'alert' : 'status'} className="font-medium">
        {message}
      </span>
      {data && (
        <span className="text-xs text-muted-foreground">
          {t('auditLogs.integrity.checkedAt', { time: formatAuditTimestamp(data.checkedAt, timezone) })}
        </span>
      )}
      <span className="text-xs text-muted-foreground">
        {t('auditLogs.integrity.retention', { years: data?.retentionYears ?? 7 })}
      </span>
      <InfoHint label={t('auditLogs.integrity.hintLabel')}>{t('auditLogs.integrity.hint')}</InfoHint>
    </section>
  )
}
