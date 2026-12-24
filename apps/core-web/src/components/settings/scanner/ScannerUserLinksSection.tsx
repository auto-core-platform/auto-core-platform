import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useAddScannerUserLink,
  useRemoveScannerUserLink,
  useSetScannerEntryBlocked,
  type ScannerIntegration,
  type ScannerOptions,
} from '@/api/scanner-integrations'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { ScannerEntryActions } from './ScannerEntryActions'

type ScannerUserLinksSectionProps = { integration: ScannerIntegration; options: ScannerOptions | undefined }

/** autoscan UserId to staff user. Every scanner write runs as the linked user. */
export function ScannerUserLinksSection({ integration, options }: ScannerUserLinksSectionProps) {
  const { t } = useTranslation('settings')
  const add = useAddScannerUserLink()
  const remove = useRemoveScannerUserLink()
  const setBlocked = useSetScannerEntryBlocked()
  const [scannerUserId, setScannerUserId] = React.useState('')
  const [userId, setUserId] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const revoked = integration.status === 'REVOKED'

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!scannerUserId.trim() || !userId) {
      setError(t('scanner.links.required'))
      return
    }
    setError(null)
    try {
      await add.mutateAsync({ id: integration.id, payload: { scannerUserId: scannerUserId.trim(), userId } })
      setScannerUserId('')
      setUserId('')
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('scanner.toast.actionFailed')))
    }
  }

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action()
    } catch (mutationError) {
      toast.error(getErrorMessage(mutationError, t('scanner.toast.actionFailed')))
    }
  }

  return (
    <div className='space-y-3'>
      {integration.userLinks.length === 0 ? <p className='text-sm text-muted-foreground'>{t('scanner.links.empty')}</p> : null}
      <ul className='space-y-2'>
        {integration.userLinks.map((link) => (
          <li key={link.id} className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm'>
            <span className='min-w-0 break-all'>
              <code className='font-mono text-xs'>{link.scannerUserId}</code> → {link.userEmail}
            </span>
            <ScannerEntryActions
              entry={link}
              revoked={revoked}
              onRemove={() => void run(() => remove.mutateAsync({ id: integration.id, linkId: link.id }))}
              onSetBlocked={(blocked) => void run(() => setBlocked.mutateAsync({ id: integration.id, kind: 'user-links', entryId: link.id, blocked }))}
            />
          </li>
        ))}
      </ul>
      {revoked ? null : (
        <form onSubmit={submit} className='grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end'>
          <div className='space-y-1'>
            <div className='flex items-center gap-1'>
              <Label htmlFor={`scanner-${integration.id}-link-id`}>{t('scanner.links.scannerUserId')}</Label>
              <InfoHint label={t('scanner.links.idHintLabel')}>{t('scanner.links.idHint')}</InfoHint>
            </div>
            <Input id={`scanner-${integration.id}-link-id`} className='min-h-11' value={scannerUserId} maxLength={120} onChange={(event) => setScannerUserId(event.target.value)} />
          </div>
          <div className='space-y-1'>
            <Label htmlFor={`scanner-${integration.id}-link-user`}>{t('scanner.links.staffUser')}</Label>
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger id={`scanner-${integration.id}-link-user`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(options?.users ?? []).map((user) => (
                  <SelectItem key={user.id} value={user.id}>{user.email}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type='submit' className='min-h-11' disabled={add.isPending}>{t('scanner.links.add')}</Button>
          {error ? <p role='alert' className='text-sm text-destructive sm:col-span-3'>{error}</p> : null}
        </form>
      )}
    </div>
  )
}
