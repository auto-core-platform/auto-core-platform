import * as React from 'react'
import { toast } from 'sonner'

import {
  PRIVACY_CHANNELS,
  PRIVACY_MANIFEST_KINDS,
  PRIVACY_PURPOSES,
  usePrivacyMutation,
  type PrivacyVersion,
} from '@/api/privacy-declaration-templates'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/error-utils'
import { AutosignDialogShell } from '../AutosignDialogShell'
import { buildManifestRows, manifestBlockedReason, rowsToManifest, type ManifestRow } from './privacy-manifest-form'

type Props = { version: PrivacyVersion | null; onClose: () => void }

function RowEditor({ row, onChange }: { row: ManifestRow; onChange: (patch: Partial<ManifestRow>) => void }) {
  const { t } = useInspectionTranslation('settings')
  const id = `privacy-row-${row.pdfField}`
  return (
    <li className='space-y-3 rounded-md border p-3' data-testid='privacy-manifest-row'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='min-w-0 break-all font-mono text-sm'>{row.pdfField}</span>
        <span className='text-xs text-muted-foreground'>{row.pdfType ? t(`autosign.privacy.pdfTypes.${row.pdfType}`) : t('autosign.privacy.pdfTypes.MISSING')}</span>
      </div>
      <div className='space-y-2'>
        <Label htmlFor={`${id}-kind`}>{t('autosign.privacy.fields.kind')}</Label>
        <Select value={row.kind} onValueChange={(value) => onChange({ kind: value as ManifestRow['kind'] })}>
          <SelectTrigger id={`${id}-kind`} className='min-h-11'><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value='NONE'>{t('autosign.privacy.kinds.NONE')}</SelectItem>
            {PRIVACY_MANIFEST_KINDS.map((kind) => <SelectItem key={kind} value={kind}>{t(`autosign.privacy.kinds.${kind}`)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {row.kind === 'CONSENT' ? (
        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-2'>
            <Label htmlFor={`${id}-purpose`}>{t('autosign.privacy.fields.purpose')} *</Label>
            <Select value={row.purpose} onValueChange={(purpose) => onChange({ purpose })}>
              <SelectTrigger id={`${id}-purpose`} aria-required='true' className='min-h-11'><SelectValue placeholder={t('autosign.privacy.fields.choose')} /></SelectTrigger>
              <SelectContent>
                {PRIVACY_PURPOSES.map((purpose) => <SelectItem key={purpose} value={purpose}>{t(`autosign.privacy.purposes.${purpose}`)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-2'>
            <Label htmlFor={`${id}-channel`}>{t('autosign.privacy.fields.channel')} *</Label>
            <Select value={row.channel} onValueChange={(channel) => onChange({ channel })}>
              <SelectTrigger id={`${id}-channel`} aria-required='true' className='min-h-11'><SelectValue placeholder={t('autosign.privacy.fields.choose')} /></SelectTrigger>
              <SelectContent>
                {PRIVACY_CHANNELS.map((channel) => <SelectItem key={channel} value={channel}>{t(`autosign.privacy.channels.${channel}`)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}
      {row.kind === 'CONSENT' || row.kind === 'NOTICE' ? (
        <div className='space-y-2'>
          <Label htmlFor={`${id}-text`}>{t('autosign.privacy.fields.textSnapshot')}</Label>
          <Textarea id={`${id}-text`} rows={3} maxLength={5000} value={row.textSnapshot} onChange={(event) => onChange({ textSnapshot: event.target.value })} />
        </div>
      ) : null}
      {row.kind !== 'NONE' ? (
        <div className='flex min-h-11 items-center gap-2'>
          <Checkbox id={`${id}-required`} checked={row.required} onCheckedChange={(checked) => onChange({ required: checked === true })} />
          <Label htmlFor={`${id}-required`}>{t('autosign.privacy.fields.required')}</Label>
        </div>
      ) : null}
    </li>
  )
}

/** Manifest editor of a draft: what each PDF field means, the exact consent texts and the text versions. */
export function PrivacyManifestDialog({ version, onClose }: Props) {
  const { t } = useInspectionTranslation('settings')
  const update = usePrivacyMutation(t('autosign.privacy.toast.failed'))
  const [rows, setRows] = React.useState<ManifestRow[]>([])
  const [notice, setNotice] = React.useState('')
  const [consent, setConsent] = React.useState('')
  const [requiresResign, setRequiresResign] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!version) return
    setRows(buildManifestRows(version.check?.fields ?? [], version.fieldManifest))
    setNotice(version.noticeTextVersion)
    setConsent(version.consentTextVersion)
    setRequiresResign(version.requiresResign)
    setError(null)
  }, [version])

  const blocked = manifestBlockedReason(rows) ?? (!notice.trim() || !consent.trim() ? 'version' : null)
  const reason = blocked ? t(`autosign.privacy.disabled.manifest.${blocked}`) : undefined
  const patchRow = (index: number, patch: Partial<ManifestRow>) => setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)))

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!version || blocked) return
    setError(null)
    try {
      await update.mutateAsync({
        kind: 'update',
        id: version.id,
        payload: { noticeTextVersion: notice.trim(), consentTextVersion: consent.trim(), requiresResign, fieldManifest: rowsToManifest(rows) },
      })
      onClose()
      toast.success(t('autosign.privacy.toast.saved'))
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('autosign.privacy.toast.failed')))
    }
  }

  return (
    <AutosignDialogShell open={version !== null} onOpenChange={(open) => !open && onClose()} title={t('autosign.privacy.manifestDialog.title')} contentClassName='max-h-[90vh] overflow-y-auto sm:max-w-2xl'>
      <form onSubmit={submit} className='space-y-4' autoComplete='off'>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='space-y-2'>
            <Label htmlFor='privacy-edit-notice' className={REQUIRED_LABEL_CLASS}>{t('autosign.privacy.fields.noticeVersion')}</Label>
            <Input id='privacy-edit-notice' className='min-h-11' aria-required='true' maxLength={40} value={notice} onChange={(event) => setNotice(event.target.value)} />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='privacy-edit-consent' className={REQUIRED_LABEL_CLASS}>{t('autosign.privacy.fields.consentVersion')}</Label>
            <Input id='privacy-edit-consent' className='min-h-11' aria-required='true' maxLength={40} value={consent} onChange={(event) => setConsent(event.target.value)} />
          </div>
        </div>
        <div className='flex min-h-11 items-center gap-2'>
          <Checkbox id='privacy-edit-resign' checked={requiresResign} onCheckedChange={(checked) => setRequiresResign(checked === true)} />
          <Label htmlFor='privacy-edit-resign'>{t('autosign.privacy.fields.requiresResign')}</Label>
        </div>
        {rows.length === 0 ? <p className='text-sm text-muted-foreground'>{t('autosign.privacy.manifestDialog.noFields')}</p> : null}
        <ul className='space-y-3'>
          {rows.map((row, index) => <RowEditor key={row.pdfField} row={row} onChange={(patch) => patchRow(index, patch)} />)}
        </ul>
        {error ? <p role='alert' className='text-sm text-destructive'>{error}</p> : null}
        <DialogFooter className='flex-col items-stretch gap-1 sm:flex-col sm:items-end'>
          <Button type='submit' className='min-h-11' disabled={Boolean(blocked) || update.isPending} aria-describedby={disabledReasonDescribedBy('privacy-manifest-reason', reason)}>
            {update.isPending ? t('autosign.privacy.manifestDialog.saving') : t('autosign.privacy.manifestDialog.save')}
          </Button>
          <DisabledReason id='privacy-manifest-reason' reason={reason} className='sm:text-right' />
        </DialogFooter>
      </form>
    </AutosignDialogShell>
  )
}
