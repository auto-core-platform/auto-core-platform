import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAutosignMutation, type AutosignConnection } from '@/api/autosign-connections'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { AutosignDialogShell } from './AutosignDialogShell'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'

type Props = { connection: AutosignConnection | null; onClose: () => void }

/** Replaces the stored key. The new key is sent once and never read back. */
export function AutosignKeyDialog({ connection, onClose }: Props) {
  const { t } = useTranslation('settings')
  const update = useAutosignMutation<AutosignConnection>(t('autosign.toast.actionFailed'))
  const [apiKey, setApiKey] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    setApiKey('')
    setError(null)
  }, [connection?.id])

  const reason = apiKey ? undefined : t('autosign.disabled.create.apiKey')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!connection || !apiKey) return
    try {
      await update.mutateAsync({ kind: 'update', id: connection.id, payload: { apiKey } })
      setApiKey('')
      onClose()
      toast.success(t('autosign.toast.keyReplaced'))
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('autosign.toast.actionFailed')))
    }
  }

  return (
    <AutosignDialogShell open={connection !== null} onOpenChange={(open) => { if (!open) onClose() }} title={t('autosign.keyDialog.title')}>
        <form onSubmit={submit} className='space-y-4' autoComplete='off'>
          <div className='space-y-2'>
            <Label htmlFor='autosign-new-key' className={REQUIRED_LABEL_CLASS}>{t('autosign.fields.apiKey')}</Label>
            <Input id='autosign-new-key' type='password' className='min-h-11' aria-required='true' autoComplete='new-password' maxLength={512} value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
          </div>
          {error ? <p role='alert' className='text-sm text-destructive'>{error}</p> : null}
          <DialogFooter className='flex-col items-stretch gap-1 sm:flex-col sm:items-end'>
            <Button type='submit' className='min-h-11' disabled={!apiKey || update.isPending} aria-describedby={disabledReasonDescribedBy('autosign-key-reason', reason)}>
              {t('autosign.keyDialog.submit')}
            </Button>
            <DisabledReason id='autosign-key-reason' reason={reason} className='sm:text-right' />
          </DialogFooter>
        </form>
    </AutosignDialogShell>
  )
}
