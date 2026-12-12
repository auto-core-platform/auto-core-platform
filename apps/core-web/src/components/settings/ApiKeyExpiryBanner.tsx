import { useTranslation } from 'react-i18next'

import type { TenantApiKey } from '@/api/api-keys'
import { Alert } from '@/components/ui/alert'
import { cn } from '@/lib/utils'

import { expiryWarning } from './api-key-expiry'

/** Settings banner for active keys that expire within 30 days (7 days: stronger tone). */
export function ApiKeyExpiryBanner({ keys }: { keys: readonly TenantApiKey[] }) {
  const { t } = useTranslation('settings')
  const warnings = keys.map((key) => expiryWarning(key)).filter((warning) => warning !== null)
  if (warnings.length === 0) return null

  const urgent = warnings.some((warning) => warning.level === 'urgent')
  return (
    <Alert
      role='status'
      data-testid='api-key-expiry-banner'
      variant={urgent ? 'destructive' : 'default'}
      className={cn(!urgent && 'border-warning/50 bg-warning/10')}
    >
      {t('apiKeys.expiryBanner', { count: warnings.length })}
    </Alert>
  )
}
