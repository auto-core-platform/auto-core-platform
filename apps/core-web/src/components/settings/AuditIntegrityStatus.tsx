import { useTranslation } from 'react-i18next'
import { useAuditIntegrity } from '@/api/audit-integrity'
import { InfoHint } from '@/components/ui/info-hint'
import { cn } from '@/lib/utils'
import { auditIntegrityView } from './audit-integrity-view'

/** Integrity of the audit log (AUT-2197). A healthy or pending check shows no text, only a deviation does (AUT-2456). */
export function AuditIntegrityStatus() {
  const { t } = useTranslation('settings')
  const { data, isError } = useAuditIntegrity()
  const { state, Icon } = auditIntegrityView(data, isError)
  const broken = state === 'BROKEN' || state === 'ANCHOR_MISMATCH'
  const message =
    state === 'BROKEN'
      ? t('auditLogs.integrity.broken', { index: data?.firstBrokenIndex ?? 0 })
      : state === 'ANCHOR_MISMATCH'
        ? t('auditLogs.integrity.anchorMismatch')
        : state === 'error'
          ? t('auditLogs.integrity.unavailable')
          : null

  return (
    <section
      aria-label={t('auditLogs.integrity.title')}
      data-testid="audit-integrity"
      data-status={state}
      className={cn('flex flex-wrap items-center gap-2 text-sm', broken && 'rounded-lg border border-destructive px-3 py-2 text-destructive')}
    >
      {message ? (
        <>
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          <span role={broken ? 'alert' : 'status'} className="font-medium">
            {message}
          </span>
        </>
      ) : null}
      <InfoHint label={t('auditLogs.integrity.hintLabel')}>
        <p>{t('auditLogs.integrity.retention', { years: data?.retentionYears ?? 7 })}</p>
        <p>{t('auditLogs.integrity.info')}</p>
      </InfoHint>
    </section>
  )
}
