import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useCreateScannerIntegration,
  useRevokeScannerIntegration,
  useRotateScannerIntegration,
  useScannerIntegrations,
  useScannerOptions,
  type ScannerIntegration,
  type ScannerSecrets,
} from '@/api/scanner-integrations'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { ScannerDuplicateWritesSection } from './ScannerDuplicateWritesSection'
import { ScannerIntegrationCard } from './ScannerIntegrationCard'
import { scannerEndpointUrl } from './scanner-endpoint'
import { ScannerSecretsDialog, SecretField } from './ScannerSecretsDialog'

type CreateDialogProps = { open: boolean; onOpenChange: (open: boolean) => void; onCreated: (secrets: ScannerSecrets) => void }

function CreateIntegrationDialog({ open, onOpenChange, onCreated }: CreateDialogProps) {
  const { t } = useTranslation('settings')
  const create = useCreateScannerIntegration()
  const [name, setName] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      setError(t('scanner.createDialog.nameRequired'))
      return
    }
    setError(null)
    try {
      const created = await create.mutateAsync({ name: name.trim() })
      setName('')
      onOpenChange(false)
      onCreated(created.secrets)
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('scanner.toast.actionFailed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('scanner.createDialog.title')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className='space-y-4'>
          <div className='space-y-2'>
            <Label htmlFor='scanner-create-name'>{t('scanner.createDialog.name')}</Label>
            <Input id='scanner-create-name' className='min-h-11' value={name} maxLength={120} placeholder={t('scanner.createDialog.namePlaceholder')} onChange={(event) => setName(event.target.value)} />
          </div>
          {error ? <p role='alert' className='text-sm text-destructive'>{error}</p> : null}
          <DialogFooter>
            <Button type='submit' className='min-h-11' disabled={create.isPending}>
              {create.isPending ? t('scanner.createDialog.creating') : t('scanner.createDialog.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type ConfirmTarget = { kind: 'rotate' | 'revoke'; integration: ScannerIntegration }

/**
 * Settings → Integrations → Scanner (autoscan), OWNER and ADMIN only (ADR-0044 section 11). The two secrets of a
 * new or rotated integration are shown once, in a dialog, and are dropped when it closes.
 */
export function ScannerSettingsTab() {
  const { t } = useTranslation(['settings', 'common'])
  const { data, error, isLoading, refetch } = useScannerIntegrations()
  const integrations = data?.data ?? []
  const { data: options } = useScannerOptions(integrations.length > 0)
  const rotate = useRotateScannerIntegration()
  const revoke = useRevokeScannerIntegration()
  const [createOpen, setCreateOpen] = React.useState(false)
  const [secrets, setSecrets] = React.useState<ScannerSecrets | null>(null)
  const [confirm, setConfirm] = React.useState<ConfirmTarget | null>(null)

  const runConfirm = async () => {
    if (!confirm) return
    try {
      if (confirm.kind === 'rotate') {
        setSecrets((await rotate.mutateAsync(confirm.integration.id)).secrets)
      } else {
        await revoke.mutateAsync(confirm.integration.id)
      }
      setConfirm(null)
    } catch (mutationError) {
      toast.error(getErrorMessage(mutationError, t('settings:scanner.toast.actionFailed')))
    }
  }

  return (
    <div className='space-y-6'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex items-center gap-2'>
          <SettingsSectionHeading title={t('settings:scanner.heading')} />
          <InfoHint label={t('settings:scanner.infoLabel')}>
            <p>{t('settings:scanner.infoAvv')}</p>
            <div className='mt-2'>
              <SecretField id='scanner-endpoint' label={t('settings:scanner.endpointLabel')} value={scannerEndpointUrl()} />
            </div>
          </InfoHint>
        </div>
        <Button className='min-h-11' onClick={() => setCreateOpen(true)}>{t('settings:scanner.createButton')}</Button>
      </div>

      {error ? (
        <div role='alert' className='flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm'>
          <span className='text-destructive'>{getErrorMessage(error, t('settings:scanner.loadFailed'))}</span>
          <Button variant='outline' className='min-h-11' onClick={() => void refetch()}>{t('settings:scanner.retry')}</Button>
        </div>
      ) : null}
      {!isLoading && !error && integrations.length === 0 ? (
        <p className='text-sm text-muted-foreground'>{t('settings:scanner.emptyState')}</p>
      ) : null}
      {integrations.map((integration) => (
        <ScannerIntegrationCard
          key={integration.id}
          integration={integration}
          options={options}
          onRotate={(target) => setConfirm({ kind: 'rotate', integration: target })}
          onRevoke={(target) => setConfirm({ kind: 'revoke', integration: target })}
        />
      ))}

      <ScannerDuplicateWritesSection />

      <CreateIntegrationDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={setSecrets} />
      <ScannerSecretsDialog secrets={secrets} onClose={() => setSecrets(null)} />

      <AlertDialog open={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm ? t(`settings:scanner.${confirm.kind}Dialog.title`) : ''}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm ? t(`settings:scanner.${confirm.kind}Dialog.description`, { name: confirm.integration.name }) : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={rotate.isPending || revoke.isPending}
              onClick={(event) => {
                event.preventDefault()
                void runConfirm()
              }}
            >
              {confirm ? t(`settings:scanner.${confirm.kind}Dialog.confirm`) : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
