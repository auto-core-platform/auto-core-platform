import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { API_KEY_REQUEST_PAGE_SIZE, type TenantApiKey, useTenantApiKeyRequests } from '@/api/api-keys'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

type ApiKeyRequestsDialogProps = { apiKey: TenantApiKey | null; onClose: () => void }

/** Read-only, paginated access log of one API key: executed and refused requests with route, scope and result. */
export function ApiKeyRequestsDialog({ apiKey, onClose }: ApiKeyRequestsDialogProps) {
  const { t } = useTranslation('settings')
  return (
    <Dialog open={apiKey !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{t('apiKeys.requests.title', { name: apiKey?.name ?? '' })}</DialogTitle>
          <DialogDescription className='sr-only'>{t('apiKeys.requests.a11y')}</DialogDescription>
        </DialogHeader>
        {apiKey ? <ApiKeyRequestsList key={apiKey.id} keyId={apiKey.id} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ApiKeyRequestsList({ keyId }: { keyId: string }) {
  const { t } = useTranslation('settings')
  const [page, setPage] = React.useState(1)
  const { data, error, isLoading, refetch } = useTenantApiKeyRequests(keyId, page, true)
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / API_KEY_REQUEST_PAGE_SIZE))

  if (error) {
    return (
      <div role='alert' className='flex items-center justify-between gap-3 text-sm text-destructive'>
        <span>{getErrorMessage(error, t('apiKeys.requests.loadFailed'))}</span>
        <Button variant='outline' className='min-h-11' onClick={() => void refetch()}>{t('apiKeys.requests.retry')}</Button>
      </div>
    )
  }
  if (isLoading) return null
  if (!data || data.data.length === 0) return <p className='text-sm text-muted-foreground'>{t('apiKeys.requests.empty')}</p>

  return (
    <div className='space-y-3'>
      <ul className='space-y-2'>
        {data.data.map((entry) => (
          <li key={entry.id} data-testid='api-key-request' className='space-y-1 rounded-md border px-3 py-2 text-sm'>
            <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1'>
              <span className='min-w-0 break-all font-medium'>{`${entry.method ?? ''} ${entry.route ?? ''}`.trim()}</span>
              <span className='text-muted-foreground'>{formatDateTime(entry.createdAt)}</span>
            </div>
            <div className='flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground'>
              <span>{entry.scope ?? t('apiKeys.requests.noScope')}</span>
              <span className={entry.outcome === 'EXECUTED' ? undefined : 'font-medium text-destructive'}>
                {`${t(`apiKeys.requests.outcomes.${entry.outcome}`)}${entry.httpStatus ? ` · HTTP ${entry.httpStatus}` : ''}`}
              </span>
              {entry.reason ? <span>{t(`apiKeys.requests.reasons.${entry.reason}`, { defaultValue: entry.reason })}</span> : null}
            </div>
          </li>
        ))}
      </ul>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='text-sm text-muted-foreground'>{t('apiKeys.requests.page', { page, count: pageCount })}</span>
        <div className='flex gap-2'>
          <Button variant='outline' className='min-h-11' disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('apiKeys.requests.previous')}</Button>
          <Button variant='outline' className='min-h-11' disabled={page >= pageCount} onClick={() => setPage(page + 1)}>{t('apiKeys.requests.next')}</Button>
        </div>
      </div>
    </div>
  )
}
