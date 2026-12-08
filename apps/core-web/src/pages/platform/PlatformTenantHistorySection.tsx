import { useTranslation } from 'react-i18next'

import {
  type PlatformTenantHistoryEntry,
  usePlatformTenantHistory,
} from '@/api/platform-tenants'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

function parseValue(raw: string | null): unknown {
  if (raw === null) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return raw
  }
}

function useChangeText() {
  const { t } = useTranslation('platform')
  return (change: PlatformTenantHistoryEntry['changes'][number]) => {
    const format = (raw: string | null) => {
      const value = parseValue(raw)
      if (value === null) return t('tenants.history.empty')
      if (typeof value === 'boolean') {
        return change.field === 'isActive'
          ? t(value ? 'tenants.form.statusActive' : 'tenants.form.statusInactive')
          : t(value ? 'tenants.history.on' : 'tenants.history.off')
      }
      return String(value)
    }
    const label = t(`tenants.history.fields.${change.field}`, { defaultValue: change.field })
    const previous = change.before === null ? '' : `${format(change.before)} → `
    return `${label}: ${previous}${format(change.after)}`
  }
}

function HistoryEntry({ entry }: { entry: PlatformTenantHistoryEntry }) {
  const { t } = useTranslation('platform')
  const changeText = useChangeText()
  return (
    <li className='space-y-1 border-b border-border pb-3 last:border-b-0' data-testid='platform-tenant-history-entry'>
      <div className='flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground'>
        <span>{entry.actorEmail ?? t('tenants.history.unknownActor')}</span>
        <time dateTime={String(entry.occurredAt)}>{formatDateTime(entry.occurredAt)}</time>
      </div>
      <p className='text-sm font-medium'>
        {entry.action === 'CREATE' ? t('tenants.history.created') : t('tenants.history.updated')}
      </p>
      <ul className='space-y-0.5 text-sm text-muted-foreground'>
        {entry.changes.map((change) => (
          <li key={change.field}>{changeText(change)}</li>
        ))}
      </ul>
    </li>
  )
}

export function PlatformTenantHistorySection({ tenantId }: { tenantId: string }) {
  const { t } = useTranslation('platform')
  const { data, error, isLoading, refetch } = usePlatformTenantHistory(tenantId)
  const entries = data?.data ?? []

  return (
    <section className='mt-6 space-y-3 border-t border-border pt-6' data-testid='platform-tenant-history'>
      <h3 className='text-sm font-semibold'>{t('tenants.history.title')}</h3>
      {isLoading ? <p className='text-sm text-muted-foreground'>{t('tenants.history.loading')}</p> : null}
      {error ? (
        <div className='flex items-center justify-between gap-3 text-sm text-destructive'>
          <span>{getErrorMessage(error, t('tenants.history.loadFailed'))}</span>
          <Button variant='outline' size='sm' className='max-sm:min-h-11' onClick={() => void refetch()}>
            {t('tenants.retry')}
          </Button>
        </div>
      ) : null}
      {!isLoading && !error && entries.length === 0 ? (
        <p className='text-sm text-muted-foreground' data-testid='platform-tenant-history-empty'>
          {t('tenants.history.emptyState')}
        </p>
      ) : null}
      {entries.length > 0 ? (
        <ul className='space-y-3'>
          {entries.map((entry) => (
            <HistoryEntry key={entry.id} entry={entry} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}
