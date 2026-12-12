import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { ScannerIntegration, ScannerOptions } from '@/api/scanner-integrations'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatDateTime } from '@/lib/format'
import { ScannerInstallationsSection } from './ScannerInstallationsSection'
import { ScannerModulesSection } from './ScannerModulesSection'
import { ScannerRequestLogSection } from './ScannerRequestLogSection'
import { ScannerSetupChecklist } from './ScannerSetupChecklist'
import { ScannerUserLinksSection } from './ScannerUserLinksSection'

const SECTIONS = ['modules', 'installations', 'users', 'requests'] as const
type Section = (typeof SECTIONS)[number]

type ScannerIntegrationCardProps = {
  integration: ScannerIntegration
  options: ScannerOptions | undefined
  onRotate: (integration: ScannerIntegration) => void
  onRevoke: (integration: ScannerIntegration) => void
}

export function ScannerIntegrationCard({ integration, options, onRotate, onRevoke }: ScannerIntegrationCardProps) {
  const { t } = useTranslation('settings')
  const [section, setSection] = React.useState<Section>('modules')
  const active = integration.status === 'ACTIVE'

  return (
    <section className='space-y-4 rounded-lg border bg-card p-4 sm:p-6' aria-label={integration.name}>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='min-w-0 space-y-1'>
          <h3 className='break-words font-medium'>{integration.name}</h3>
          <p className='break-all text-xs text-muted-foreground'>
            {t('scanner.usernameLabel')}: <code className='font-mono'>{integration.basicUsername}</code>
          </p>
          <p className='text-xs text-muted-foreground'>
            {t('scanner.lastUsed')}: {integration.lastUsedAt ? formatDateTime(integration.lastUsedAt) : t('scanner.never')}
          </p>
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          <StatusBadge status={integration.status} />
          {active ? (
            <>
              <Button variant='outline' className='min-h-11' onClick={() => onRotate(integration)}>{t('scanner.actions.rotate')}</Button>
              <Button variant='outline' className='min-h-11' onClick={() => onRevoke(integration)}>{t('scanner.actions.revoke')}</Button>
            </>
          ) : null}
        </div>
      </div>
      <ScannerSetupChecklist integration={integration} />
      <Tabs value={section} onValueChange={(value) => setSection(value as Section)}>
        <TabsList className='grid h-auto w-full grid-cols-2 sm:grid-cols-4'>
          {SECTIONS.map((id) => (
            <TabsTrigger key={id} value={id}>{t(`scanner.sections.${id}`)}</TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value='modules'><ScannerModulesSection integration={integration} /></TabsContent>
        <TabsContent value='installations'><ScannerInstallationsSection integration={integration} options={options} /></TabsContent>
        <TabsContent value='users'><ScannerUserLinksSection integration={integration} options={options} /></TabsContent>
        <TabsContent value='requests'><ScannerRequestLogSection integrationId={integration.id} active={section === 'requests'} /></TabsContent>
      </Tabs>
    </section>
  )
}
