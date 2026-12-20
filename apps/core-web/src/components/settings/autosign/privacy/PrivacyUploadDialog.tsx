import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { PRIVACY_CUSTOMER_TYPES, usePrivacyMutation, type PrivacyCustomerType } from '@/api/privacy-declaration-templates'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { AutosignDialogShell } from '../AutosignDialogShell'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  entities: ReadonlyArray<{ id: string; name: string }>
}

type UploadReason = 'entity' | 'file' | 'noticeVersion' | 'consentVersion'

const MAX_PDF_BYTES = 2 * 1024 * 1024

/** First missing required value; `null` when the dialog may submit. */
function uploadBlockedReason(form: { entityId: string; file: File | null; notice: string; consent: string }): UploadReason | null {
  if (!form.entityId) return 'entity'
  if (!form.file) return 'file'
  if (!form.notice.trim()) return 'noticeVersion'
  return form.consent.trim() ? null : 'consentVersion'
}

/** New draft version: PDF, legal entity, customer type and the two text versions. The check runs on the server. */
export function PrivacyUploadDialog({ open, onOpenChange, entities }: Props) {
  const { t } = useTranslation('settings')
  const upload = usePrivacyMutation(t('autosign.privacy.toast.failed'))
  const [entityId, setEntityId] = React.useState('')
  const [customerType, setCustomerType] = React.useState<PrivacyCustomerType>('PRIVATE')
  const [file, setFile] = React.useState<File | null>(null)
  const [notice, setNotice] = React.useState('')
  const [consent, setConsent] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setEntityId(entities.length === 1 ? entities[0].id : '')
    setCustomerType('PRIVATE')
    setFile(null)
    setNotice('')
    setConsent('')
    setError(null)
  }, [open, entities])

  const blocked = uploadBlockedReason({ entityId, file, notice, consent })
  const tooLarge = file !== null && file.size > MAX_PDF_BYTES
  const reason = tooLarge ? t('autosign.privacy.disabled.upload.tooLarge') : blocked ? t(`autosign.privacy.disabled.upload.${blocked}`) : undefined

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (blocked || tooLarge || !file) return
    setError(null)
    try {
      await upload.mutateAsync({
        kind: 'upload',
        input: { file, legalEntityId: entityId, customerType, noticeTextVersion: notice.trim(), consentTextVersion: consent.trim() },
      })
      onOpenChange(false)
      toast.success(t('autosign.privacy.toast.uploaded'))
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('autosign.privacy.toast.failed')))
    }
  }

  return (
    <AutosignDialogShell open={open} onOpenChange={onOpenChange} title={t('autosign.privacy.uploadDialog.title')}>
      <form onSubmit={submit} className='space-y-4' autoComplete='off'>
        <div className='space-y-2'>
          <Label htmlFor='privacy-entity' className={REQUIRED_LABEL_CLASS}>{t('autosign.fields.legalEntity')}</Label>
          <Select value={entityId} onValueChange={setEntityId}>
            <SelectTrigger id='privacy-entity' aria-required='true' className='min-h-11'><SelectValue placeholder={t('autosign.createDialog.entityPlaceholder')} /></SelectTrigger>
            <SelectContent>
              {entities.map((entity) => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-2'>
          <Label htmlFor='privacy-type' className={REQUIRED_LABEL_CLASS}>{t('autosign.privacy.fields.customerType')}</Label>
          <Select value={customerType} onValueChange={(value) => setCustomerType(value as PrivacyCustomerType)}>
            <SelectTrigger id='privacy-type' aria-required='true' className='min-h-11'><SelectValue /></SelectTrigger>
            <SelectContent>
              {PRIVACY_CUSTOMER_TYPES.map((type) => <SelectItem key={type} value={type}>{t(`autosign.privacy.customerTypes.${type}`)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-2'>
          <Label htmlFor='privacy-file' className={REQUIRED_LABEL_CLASS}>{t('autosign.privacy.fields.file')}</Label>
          <Input id='privacy-file' type='file' accept='application/pdf,.pdf' className='min-h-11' aria-required='true' onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </div>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='space-y-2'>
            <Label htmlFor='privacy-notice' className={REQUIRED_LABEL_CLASS}>{t('autosign.privacy.fields.noticeVersion')}</Label>
            <Input id='privacy-notice' className='min-h-11' aria-required='true' maxLength={40} placeholder='2026-12' value={notice} onChange={(event) => setNotice(event.target.value)} />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='privacy-consent' className={REQUIRED_LABEL_CLASS}>{t('autosign.privacy.fields.consentVersion')}</Label>
            <Input id='privacy-consent' className='min-h-11' aria-required='true' maxLength={40} placeholder='2026-12' value={consent} onChange={(event) => setConsent(event.target.value)} />
          </div>
        </div>
        {error ? <p role='alert' className='text-sm text-destructive'>{error}</p> : null}
        <DialogFooter className='flex-col items-stretch gap-1 sm:flex-col sm:items-end'>
          <Button type='submit' className='min-h-11' disabled={Boolean(reason) || upload.isPending} aria-describedby={disabledReasonDescribedBy('privacy-upload-reason', reason)}>
            {upload.isPending ? t('autosign.privacy.uploadDialog.uploading') : t('autosign.privacy.uploadDialog.submit')}
          </Button>
          <DisabledReason id='privacy-upload-reason' reason={reason} className='sm:text-right' />
        </DialogFooter>
      </form>
    </AutosignDialogShell>
  )
}
