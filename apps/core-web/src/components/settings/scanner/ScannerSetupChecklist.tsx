import { Check, Circle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { ScannerIntegration } from '@/api/scanner-integrations'

import { scannerSetup } from './scanner-setup'

type ScannerSetupChecklistProps = { integration: ScannerIntegration }

/** Setup status of one integration: credentials, modules, installation, user, first request. */
export function ScannerSetupChecklist({ integration }: ScannerSetupChecklistProps) {
  const { t } = useTranslation('settings')
  if (integration.status !== 'ACTIVE') return null
  const setup = scannerSetup(integration)
  const detail = (id: string) =>
    id === 'modules' ? ` (${setup.enabledModules}/${setup.totalModules})` : id === 'installations' ? ` (${integration.installations.length})` : id === 'users' ? ` (${integration.userLinks.length})` : ''

  return (
    <div className='space-y-2' data-testid='scanner-setup'>
      <p className='text-sm font-medium'>{setup.ready ? t('scanner.setup.ready') : t('scanner.setup.title')}</p>
      <ol className='flex flex-wrap gap-x-4 gap-y-1 text-sm' aria-label={t('scanner.setup.title')}>
        {setup.steps.map((step) => (
          <li key={step.id} className='flex items-center gap-1.5'>
            {step.done ? <Check className='h-4 w-4 text-primary' aria-hidden='true' /> : <Circle className='h-4 w-4 text-muted-foreground' aria-hidden='true' />}
            <span className={step.done ? '' : 'text-muted-foreground'}>
              {t(`scanner.setup.steps.${step.id}`)}{detail(step.id)}
              <span className='sr-only'>: {step.done ? t('scanner.setup.done') : t('scanner.setup.open')}</span>
            </span>
          </li>
        ))}
      </ol>
      {setup.noModules ? <p role='status' className='text-sm text-destructive'>{t('scanner.setup.noModules')}</p> : null}
    </div>
  )
}
