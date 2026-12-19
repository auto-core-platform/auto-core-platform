import { useTranslation } from 'react-i18next'

import type { Access } from '@/access/access'
import { useAutosignFailedRequests, type AutosignConnection, type AutosignFailedRequest } from '@/api/autosign-connections'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { createAutosignFailedRequestActions } from '@/features/actions/autosign-connection-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { failedReasonKey } from './autosign-view'

type Props = {
  connection: AutosignConnection
  access: Access
  onRetry: (request: AutosignFailedRequest) => void
}

/** Settings → autosign → "Fehlgeschlagene Anfragen" (ADR-0049 §5.5): the dead-letter list of one connection. */
export function AutosignFailedRequests({ connection, access, onRetry }: Props) {
  const { t } = useTranslation('settings')
  const { data, error, isLoading, refetch } = useAutosignFailedRequests(connection.id)
  const actions = createAutosignFailedRequestActions(t)
  const requests = data?.data ?? []

  return (
    <div className='space-y-3 border-t pt-4' data-testid='autosign-failed-requests'>
      <div className='flex items-center gap-2'>
        <h4 className='text-sm font-medium'>{t('autosign.failed.heading')}</h4>
        <InfoHint label={t('autosign.failed.infoLabel')}>
          <p>{t('autosign.failed.info')}</p>
        </InfoHint>
      </div>
      {error ? (
        <div role='alert' className='flex flex-wrap items-center justify-between gap-3 text-sm'>
          <span className='text-destructive'>{getErrorMessage(error, t('autosign.failed.loadFailed'))}</span>
          <Button variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => void refetch()}>{t('autosign.retry')}</Button>
        </div>
      ) : null}
      {!isLoading && !error && requests.length === 0 ? <p className='text-sm text-muted-foreground'>{t('autosign.failed.empty')}</p> : null}
      {requests.length > 0 ? (
        <ul className='space-y-2' aria-label={t('autosign.failed.heading')}>
          {requests.map((request) => (
            <li key={request.id} className='flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm' data-testid='autosign-failed-row'>
              <div className='min-w-0 space-y-1'>
                <p className='flex flex-wrap items-center gap-2 font-medium'>
                  <span>{t(`autosign.failed.kind.${request.kind}`)}</span>
                  <Badge variant='secondary'>{t(`autosign.failed.channel.${request.channel}`)}</Badge>
                </p>
                <p className='break-words text-muted-foreground'>
                  {t(`autosign.failed.reason.${failedReasonKey(request.errorType)}`)}
                  {request.errorCode ? <> <code className='font-mono'>{request.errorCode}</code></> : null}
                </p>
                <p className='text-xs text-muted-foreground'>{t('autosign.failed.failedAt', { date: formatDateTime(request.failedAt) })}</p>
              </div>
              <RegistryActionByIdButton
                definitions={actions}
                actionId={ids.autosignFailedRequestRetry}
                record={request}
                runContext={{ retry: onRetry }}
                access={access}
                variant='outline'
                className='min-h-11'
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
