import { useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useRevenueStatement } from '@/api/revenue-statement'
import { useMySites } from '@/api/sites'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { PageHeader } from '@/components/layout/PageHeader'
import { DateField } from '@/components/ui/date-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createRevenueExportAction } from '@/features/actions/revenue-actions'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { downloadCsv } from '@/lib/csv'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { serializeRevenueCsv } from './revenue-csv'
import { RevenueSections } from './revenue-sections'

export default function RevenuePage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const access = useAccess()
  const activeSiteId = useAuthSession().data?.activeSiteId ?? ''
  const sites = useMySites().data ?? []
  const [searchParams, setSearchParams] = useSearchParams()
  const filter = {
    from: searchParams.get('from') ?? '',
    to: searchParams.get('to') ?? '',
    siteId: searchParams.get('siteId') ?? '',
  }
  const isReversed = filter.from !== '' && filter.to !== '' && filter.from > filter.to
  const query = useRevenueStatement(filter, !isReversed)
  const statement = isReversed ? undefined : query.data

  const setParam = (key: 'from' | 'to' | 'siteId', value: string) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )

  const action = useMemo(() => createRevenueExportAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(
    () => (statement ? { hasDocuments: statement.documents.length > 0 } : null),
    [statement],
  )
  const runContext = useMemo(
    () => ({
      exportCsv: () => {
        if (!statement) return
        const { from, to } = statement.period
        downloadCsv(serializeRevenueCsv(statement, t), `${t('revenue.fileName')}-${from}_${to}.csv`)
      },
    }),
    [statement, t],
  )
  useRegistryActionParam(definitions, record, runContext, access)

  return (
    <div className='space-y-4 pb-20 sm:pb-0'>
      <PageHeader
        className='mb-0'
        title={t('revenue.title')}
        actions={
          <RegistryActionButton
            className='min-h-11'
            action={action}
            record={record ?? { hasDocuments: false }}
            runContext={runContext}
            access={access}
          />
        }
      />
      <div className='flex flex-wrap items-end gap-3'>
        {(['from', 'to'] as const).map((key) => (
          <div key={key} className='grid gap-1 text-sm'>
            <label htmlFor={`revenue-${key}`}>{t(`revenue.${key}`)}</label>
            <DateField
              id={`revenue-${key}`}
              aria-label={t(`revenue.${key}`)}
              value={filter[key] || (query.data?.period[key] ?? '')}
              onChange={(value) => setParam(key, value)}
              className='h-11'
            />
          </div>
        ))}
        {sites.length > 1 ? (
          <div className='grid gap-1 text-sm'>
            <label htmlFor='revenue-site'>{t('revenue.site')}</label>
            <Select value={filter.siteId || activeSiteId} onValueChange={(value) => setParam('siteId', value)}>
              <SelectTrigger id='revenue-site' className='min-h-11 w-52'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sites.map((site) => (
                  <SelectItem key={site.id} value={site.id}>
                    {site.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
      {isReversed ? (
        <p role='alert' className='text-sm text-destructive'>
          {t('revenue.reversedPeriod')}
        </p>
      ) : query.isError ? (
        <DashboardCardError
          message={getErrorMessage(query.error, t('revenue.loadFailed'))}
          onRetry={() => void query.refetch()}
        />
      ) : statement ? (
        <RevenueSections statement={statement} />
      ) : (
        <TableSkeleton cols={4} />
      )}
    </div>
  )
}
