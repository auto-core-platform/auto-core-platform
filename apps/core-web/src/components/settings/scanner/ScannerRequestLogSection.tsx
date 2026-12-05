import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { REQUEST_LOG_PAGE_SIZE, useScannerRequests } from '@/api/scanner-integrations'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

type ScannerRequestLogSectionProps = { integrationId: string; active: boolean }

/** Read-only, paginated request log of one integration. */
export function ScannerRequestLogSection({ integrationId, active }: ScannerRequestLogSectionProps) {
  const { t } = useTranslation('settings')
  const [page, setPage] = React.useState(1)
  const { data, error, isLoading } = useScannerRequests(integrationId, page, active)
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / REQUEST_LOG_PAGE_SIZE))

  if (error) return <p role='alert' className='text-sm text-destructive'>{getErrorMessage(error, t('scanner.loadFailed'))}</p>
  if (isLoading) return null
  if (!data || data.data.length === 0) return <p className='text-sm text-muted-foreground'>{t('scanner.requests.empty')}</p>

  return (
    <div className='space-y-3'>
      <ul className='space-y-2'>
        {data.data.map((entry) => (
          <li key={entry.id} className='grid gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-sm sm:grid-cols-[1fr_auto_auto_auto]'>
            <span className='min-w-0 break-all font-medium'>{entry.operation}</span>
            <span>{t(`scanner.requests.outcomes.${entry.outcome}`)}</span>
            <span className='text-muted-foreground'>{`${t('scanner.requests.status')} ${entry.statusCode} · ${entry.latencyMs} ms`}</span>
            <span className='text-muted-foreground'>{formatDateTime(entry.createdAt)}</span>
          </li>
        ))}
      </ul>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='text-sm text-muted-foreground'>{t('scanner.requests.page', { page, count: pageCount })}</span>
        <div className='flex gap-2'>
          <Button variant='outline' className='min-h-11' disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('scanner.requests.previous')}</Button>
          <Button variant='outline' className='min-h-11' disabled={page >= pageCount} onClick={() => setPage(page + 1)}>{t('scanner.requests.next')}</Button>
        </div>
      </div>
    </div>
  )
}
