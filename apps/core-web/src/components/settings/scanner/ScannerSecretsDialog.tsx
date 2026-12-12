import { Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { ScannerSecrets } from '@/api/scanner-integrations'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { OneTimeSecretDialog, useOneTimeSecret } from '../OneTimeSecretDialog'
import { scannerEndpointUrl } from './scanner-endpoint'
import { groupKey } from './scanner-setup'

type CopyFieldProps = { id: string; label: string; value: string; /** Counts toward lifting the close prompt (access key, token). */ secret?: boolean }

export function CopyField({ id, label, value, secret = false }: CopyFieldProps) {
  const { t } = useTranslation('settings')
  const { markCopied } = useOneTimeSecret()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      if (secret) markCopied(id)
      toast.success(t('scanner.toast.copied'))
    } catch {
      toast.error(t('scanner.toast.copyFailed'))
    }
  }
  return (
    <div className='space-y-2'>
      <Label htmlFor={id}>{label}</Label>
      <div className='flex gap-2'>
        <Input id={id} readOnly value={value} className='min-w-0 font-mono text-xs' onFocus={(event) => event.currentTarget.select()} />
        <Button type='button' variant='outline' className='min-h-11 shrink-0' aria-label={`${t('scanner.actions.copy')} ${label}`} onClick={() => void copy()}>
          <Copy className='h-4 w-4' aria-hidden='true' />
        </Button>
      </div>
    </div>
  )
}

type ScannerSecretsDialogProps = { secrets: ScannerSecrets | null; onClose: () => void }

/** The two secrets are shown here once; the parent drops them when the dialog closes. */
export function ScannerSecretsDialog({ secrets, onClose }: ScannerSecretsDialogProps) {
  const { t } = useTranslation('settings')
  return (
    <OneTimeSecretDialog open={secrets !== null} title={t('scanner.secretsDialog.title')} secretCount={2} onClose={onClose}>
      <CopyField id='scanner-secret-endpoint' label={t('scanner.endpointLabel')} value={scannerEndpointUrl()} />
      <CopyField id='scanner-secret-username' label={t('scanner.secretsDialog.username')} value={secrets?.basicUsername ?? ''} />
      <CopyField id='scanner-secret-key' label={t('scanner.secretsDialog.accessKey')} secret value={secrets?.accessKey ?? ''} />
      {secrets ? (
        <div className='space-y-1'>
          <p className='text-sm font-medium'>{t('scanner.secretsDialog.groupedKey')}</p>
          <p data-testid='scanner-secret-key-grouped' className='break-words rounded-md border bg-muted px-3 py-2 font-mono text-base leading-relaxed tracking-wide'>
            {groupKey(secrets.accessKey)}
          </p>
        </div>
      ) : null}
      <CopyField id='scanner-secret-token' label={t('scanner.secretsDialog.token')} secret value={secrets?.authenticationToken ?? ''} />
      <p className='text-sm text-muted-foreground'>{t('scanner.secretsDialog.nextStep')}</p>
    </OneTimeSecretDialog>
  )
}
