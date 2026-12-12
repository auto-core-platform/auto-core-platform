import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export type IntegrationStatusKind = 'notConfigured' | 'configured' | 'connected' | 'error'

export type IntegrationStatusLine = {
  key: string
  label?: string
  kind: IntegrationStatusKind
  /** Plain-language outcome text, already translated. */
  text: string
}

const BADGE_VARIANT: Record<IntegrationStatusKind, 'outline' | 'secondary' | 'destructive'> = {
  notConfigured: 'outline',
  configured: 'secondary',
  connected: 'secondary',
  error: 'destructive',
}

/**
 * Generic "integration" block: status, "Test connection" button and the
 * features that stay unavailable without a working setup.
 */
export function IntegrationStatus({
  kind,
  lines,
  dependentHint,
  testing,
  testDisabled,
  onTest,
}: {
  kind: IntegrationStatusKind
  lines: readonly IntegrationStatusLine[]
  dependentHint?: string | null
  testing: boolean
  testDisabled?: boolean
  onTest: () => void
}) {
  const { t } = useTranslation('settings')
  const statusLabel = {
    notConfigured: t('integration.status.notConfigured'),
    configured: t('integration.status.configured'),
    connected: t('integration.status.connected'),
    error: t('integration.status.error'),
  }[kind]

  return (
    <div className='space-y-3 rounded-md border p-4' data-testid='integration-status'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <Badge variant={BADGE_VARIANT[kind]} data-testid='integration-status-badge'>
          {statusLabel}
        </Badge>
        <Button
          type='button'
          variant='outline'
          className='max-sm:min-h-11'
          disabled={testing || testDisabled}
          onClick={onTest}
        >
          {testing ? t('integration.testing') : t('integration.test')}
        </Button>
      </div>
      {lines.length > 0 ? (
        <ul className='space-y-1 text-sm' role='status' aria-live='polite'>
          {lines.map((line) => (
            <li key={line.key} className={line.kind === 'error' ? 'text-destructive' : undefined}>
              {line.label ? <span className='font-medium'>{line.label}: </span> : null}
              {line.text}
            </li>
          ))}
        </ul>
      ) : null}
      {dependentHint ? <p className='text-sm text-muted-foreground'>{dependentHint}</p> : null}
    </div>
  )
}
