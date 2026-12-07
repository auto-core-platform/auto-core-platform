import { Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { ScannerSecrets } from '@/api/scanner-integrations'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { scannerEndpointUrl } from '@/components/settings/scanner/scanner-endpoint'
import { Label } from '@/components/ui/label'

type SecretFieldProps = { id: string; label: string; value: string }

export function SecretField({ id, label, value }: SecretFieldProps) {
  const { t } = useTranslation('settings')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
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
    <Dialog open={secrets !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('scanner.secretsDialog.title')}</DialogTitle>
        </DialogHeader>
        <SecretField id='scanner-secret-endpoint' label={t('scanner.endpointLabel')} value={scannerEndpointUrl()} />
        <SecretField id='scanner-secret-username' label={t('scanner.secretsDialog.username')} value={secrets?.basicUsername ?? ''} />
        <SecretField id='scanner-secret-key' label={t('scanner.secretsDialog.accessKey')} value={secrets?.accessKey ?? ''} />
        <SecretField id='scanner-secret-token' label={t('scanner.secretsDialog.token')} value={secrets?.authenticationToken ?? ''} />
        <DialogFooter>
          <Button className='min-h-11' onClick={onClose}>{t('scanner.secretsDialog.done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
