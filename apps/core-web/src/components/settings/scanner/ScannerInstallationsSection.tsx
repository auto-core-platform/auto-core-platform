import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useAddScannerInstallation,
  useRemoveScannerInstallation,
  useRemoveScannerMapping,
  useSetScannerEntryBlocked,
  type ScannerIntegration,
  type ScannerOptions,
} from '@/api/scanner-integrations'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { ScannerEntryActions } from './ScannerEntryActions'
import { ScannerMappingForm } from './ScannerMappingForm'

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type ScannerInstallationsSectionProps = { integration: ScannerIntegration; options: ScannerOptions | undefined }

/** autoscan installations of one integration, each with its storage-code mappings. */
export function ScannerInstallationsSection({ integration, options }: ScannerInstallationsSectionProps) {
  const { t } = useTranslation('settings')
  const addInstallation = useAddScannerInstallation()
  const removeInstallation = useRemoveScannerInstallation()
  const removeMapping = useRemoveScannerMapping()
  const setBlocked = useSetScannerEntryBlocked()
  const [installationId, setInstallationId] = React.useState('')
  const [name, setName] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const revoked = integration.status === 'REVOKED'
  const siteName = (siteId: string) => options?.sites.find((site) => site.id === siteId)?.name ?? siteId
  const binCode = (binId: string) => options?.locations.find((location) => location.id === binId)?.code ?? binId

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action()
    } catch (mutationError) {
      toast.error(getErrorMessage(mutationError, t('scanner.toast.actionFailed')))
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!GUID.test(installationId.trim())) {
      setError(t('scanner.installations.idInvalid'))
      return
    }
    setError(null)
    try {
      await addInstallation.mutateAsync({
        id: integration.id,
        payload: { installationId: installationId.trim(), ...(name.trim() ? { name: name.trim() } : {}) },
      })
      setInstallationId('')
      setName('')
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('scanner.toast.actionFailed')))
    }
  }

  return (
    <div className='space-y-4'>
      {integration.installations.length === 0 ? <p className='text-sm text-muted-foreground'>{t('scanner.installations.empty')}</p> : null}
      {integration.installations.map((installation) => (
        <div key={installation.id} className='space-y-3 rounded-md border p-3'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='min-w-0'>
              <code className='break-all font-mono text-xs'>{installation.installationId}</code>
              {installation.name ? <div className='text-sm text-muted-foreground'>{installation.name}</div> : null}
            </div>
            <ScannerEntryActions
              entry={installation}
              revoked={revoked}
              onRemove={() => void run(() => removeInstallation.mutateAsync({ id: integration.id, installationRowId: installation.id }))}
              onSetBlocked={(blocked) => void run(() => setBlocked.mutateAsync({ id: integration.id, kind: 'installations', entryId: installation.id, blocked }))}
            />
          </div>
          <ul className='space-y-2'>
            {installation.mappings.map((mapping) => (
              <li key={mapping.id} className='flex flex-wrap items-center justify-between gap-2 text-sm'>
                <span className='min-w-0 break-all'>
                  <code className='font-mono text-xs'>{mapping.storageCode}</code> → {siteName(mapping.siteId)}
                  {mapping.receivingBinId ? ` · ${t('scanner.mappings.receivingBinRow', { bin: binCode(mapping.receivingBinId) })}` : ''}
                </span>
                <Button
                  variant='outline'
                  size='sm'
                  className='min-h-11'
                  onClick={() => void run(() => removeMapping.mutateAsync({ id: integration.id, mappingId: mapping.id }))}
                >
                  {t('scanner.actions.remove')}
                </Button>
              </li>
            ))}
          </ul>
          {installation.mappings.length === 0 ? <p className='text-sm text-muted-foreground'>{t('scanner.mappings.empty')}</p> : null}
          {revoked ? null : <ScannerMappingForm integrationId={integration.id} installation={installation} options={options} />}
        </div>
      ))}
      {revoked ? null : (
        <form onSubmit={submit} className='grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end'>
          <div className='space-y-1'>
            <div className='flex items-center gap-1'>
              <Label htmlFor={`scanner-${integration.id}-installation`}>{t('scanner.installations.idLabel')}</Label>
              <InfoHint label={t('scanner.installations.idHintLabel')}>{t('scanner.installations.idHint')}</InfoHint>
            </div>
            <Input id={`scanner-${integration.id}-installation`} className='min-h-11' value={installationId} onChange={(event) => setInstallationId(event.target.value)} />
          </div>
          <div className='space-y-1'>
            <Label htmlFor={`scanner-${integration.id}-installation-name`}>{t('scanner.installations.nameLabel')}</Label>
            <Input id={`scanner-${integration.id}-installation-name`} className='min-h-11' value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
          </div>
          <Button type='submit' className='min-h-11' disabled={addInstallation.isPending}>{t('scanner.installations.add')}</Button>
          {error ? <p role='alert' className='text-sm text-destructive sm:col-span-3'>{error}</p> : null}
        </form>
      )}
    </div>
  )
}
