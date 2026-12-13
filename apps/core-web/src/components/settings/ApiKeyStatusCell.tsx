import { useTranslation } from 'react-i18next'

import type { TenantApiKey } from '@/api/api-keys'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { formatDateTime } from '@/lib/format'

/** Status badge plus, for revoked keys, when and by whom the key was revoked. */
export function ApiKeyStatusCell({ apiKey }: { apiKey: TenantApiKey }) {
  const { t } = useTranslation('settings')
  const revokedNote =
    apiKey.status === 'REVOKED' && apiKey.revokedAt
      ? apiKey.revokedByEmail
        ? t('apiKeys.revokedByAt', { date: formatDateTime(apiKey.revokedAt), user: apiKey.revokedByEmail })
        : t('apiKeys.revokedAt', { date: formatDateTime(apiKey.revokedAt) })
      : null

  return (
    <div className='space-y-1'>
      <div className='flex flex-wrap gap-1'>
        <StatusBadge status={apiKey.status} />
        {apiKey.replacedByKeyId ? <Badge variant='outline'>{t('apiKeys.replaced')}</Badge> : null}
      </div>
      {revokedNote ? (
        <div className='max-w-48 break-words text-xs text-muted-foreground sm:max-w-none' data-testid='api-key-revoked-note'>
          {revokedNote}
        </div>
      ) : null}
    </div>
  )
}
