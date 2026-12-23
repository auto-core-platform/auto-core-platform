import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useDisposeTyreSet, useUploadTyreSetDocument } from '@/api/tyre-disposal'
import type { TyreSet } from '@/api/tyre-storage'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { TimeField } from '@/components/ui/time-field'
import { useKeyboardInset } from '@/hooks/useKeyboardInset'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import {
  buildDisposeBody,
  disposeBlockedReason,
  DOCUMENT_ACCEPT,
  type ConsentType,
  type DisposeForm,
} from './disposal-form'

const CONSENT_TYPES: ConsentType[] = ['WRITTEN', 'VERBAL']

type FieldsProps = {
  form: DisposeForm
  onChange: (patch: Partial<DisposeForm>) => void
  disabled: boolean
}

function ConsentTypeFields({ form, onChange, disabled }: FieldsProps) {
  const { t } = useTranslation('inventory')
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span id="tyre-disposal-consent-label" className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{t('tyreStorage.disposal.consentType')}</span>
        <InfoHint label={t('tyreStorage.disposal.consentHintLabel')}>{t('tyreStorage.disposal.consentHint')}</InfoHint>
      </div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="tyre-disposal-consent-label" aria-required="true">
        {CONSENT_TYPES.map((type) => (
          <label key={type} className="flex min-h-11 flex-1 items-center gap-2 rounded-md border px-3 text-sm">
            <input type="radio" name="tyre-disposal-consent" className="size-5" value={type} required
              checked={form.consentType === type} disabled={disabled} onChange={() => onChange({ consentType: type })} />
            {t(`tyreStorage.disposal.type.${type}`)}
          </label>
        ))}
      </div>
    </div>
  )
}

function WrittenFields({ onChange, disabled }: FieldsProps) {
  const { t } = useTranslation('inventory')
  return (
    <div className="space-y-2">
      <Label htmlFor="tyre-disposal-document" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.disposal.document')}</Label>
      <Input id="tyre-disposal-document" type="file" className="min-h-11" accept={DOCUMENT_ACCEPT} aria-required="true"
        disabled={disabled} onChange={(event) => onChange({ file: event.target.files?.[0] ?? null })} />
    </div>
  )
}

function VerbalFields({ form, onChange, disabled }: FieldsProps) {
  const { t } = useTranslation('inventory')
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="tyre-disposal-person" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.disposal.personName')}</Label>
        <Input id="tyre-disposal-person" className="min-h-11" maxLength={120} aria-required="true" disabled={disabled}
          value={form.personName} onChange={(event) => onChange({ personName: event.target.value })} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="tyre-disposal-time" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.disposal.consentTime')}</Label>
        <TimeField id="tyre-disposal-time" className="min-h-11" required disabled={disabled}
          value={form.consentTime} onChange={(consentTime) => onChange({ consentTime })} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="tyre-disposal-staff" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.disposal.staffName')}</Label>
        <Input id="tyre-disposal-staff" className="min-h-11" maxLength={120} aria-required="true" disabled={disabled}
          value={form.staffName} onChange={(event) => onChange({ staffName: event.target.value })} />
      </div>
    </>
  )
}

function useDisposeSubmit(tyreSetId: string, form: DisposeForm, onDone: () => void) {
  const { t } = useTranslation('inventory')
  const upload = useUploadTyreSetDocument(tyreSetId)
  const dispose = useDisposeTyreSet(tyreSetId)
  /** A refused disposal is retried with the document already filed, not with a second copy. */
  const filed = useRef<{ file: File; id: string } | null>(null)

  const documentId = async (file: File) => {
    if (filed.current?.file !== file) {
      const document = await upload.mutateAsync({ file, kind: 'CONSENT' })
      filed.current = { file, id: document.id }
    }
    return filed.current.id
  }

  const submit = async () => {
    const { consentType, file } = form
    if (!consentType) return
    try {
      const id = consentType === 'WRITTEN' && file ? await documentId(file) : undefined
      await dispose.mutateAsync(buildDisposeBody({ ...form, consentType }, id))
      toast.success(t(consentType === 'WRITTEN' ? 'tyreStorage.disposal.disposed' : 'tyreStorage.disposal.marked'))
      onDone()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('tyreStorage.disposal.failed')))
    }
  }
  return { submit, pending: upload.isPending || dispose.isPending }
}

export function TyreDisposeDialog({ tyreSet, onClose }: { tyreSet: TyreSet; onClose: () => void }) {
  const { t } = useTranslation(['inventory', 'common'])
  const { user } = useAuth()
  const [form, setForm] = useState<DisposeForm>(() => ({
    reason: '', consentType: '', consentDate: '', file: null, personName: '', consentTime: '', staffName: user?.displayName ?? '',
  }))
  useKeyboardInset(true)
  const today = todayInputValue()
  const blocked = disposeBlockedReason(form, today)
  const { submit, pending } = useDisposeSubmit(tyreSet.id, form, onClose)
  const onChange = (patch: Partial<DisposeForm>) => setForm((current) => ({ ...current, ...patch }))
  const reason = blocked ? t(`inventory:tyreStorage.disposal.blocked.${blocked}`) : null
  const fields = { form, onChange, disabled: pending }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent fullScreenOnPhone aria-describedby="tyre-disposal-subject"
        className="max-h-[90dvh] sm:max-w-xl max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px)+var(--kb-inset,0px))]">
        <form noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); if (!blocked && !pending) void submit() }}>
          <DialogHeader>
            <DialogTitle>{t('inventory:tyreStorage.disposal.title')}</DialogTitle>
            <p id="tyre-disposal-subject" className="text-sm font-medium">
              {[tyreSet.label, tyreSet.number, tyreSet.customerName].filter(Boolean).join(' · ')}
            </p>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="tyre-disposal-reason" className={REQUIRED_LABEL_CLASS}>{t('inventory:tyreStorage.disposal.reason')}</Label>
              <Textarea id="tyre-disposal-reason" rows={2} maxLength={500} aria-required="true" disabled={pending}
                value={form.reason} onChange={(event) => onChange({ reason: event.target.value })} />
            </div>
            <ConsentTypeFields {...fields} />
            <div className="space-y-2">
              <Label htmlFor="tyre-disposal-date" className={REQUIRED_LABEL_CLASS}>{t('inventory:tyreStorage.disposal.consentDate')}</Label>
              <DateField id="tyre-disposal-date" className="min-h-11" required maxDate={today} disabled={pending}
                value={form.consentDate} onChange={(consentDate) => onChange({ consentDate })} />
            </div>
            {form.consentType === 'WRITTEN' ? <WrittenFields {...fields} /> : null}
            {form.consentType === 'VERBAL' ? <VerbalFields {...fields} /> : null}
          </div>
          <DialogFooter>
            <Button type="submit" variant="destructive" className="min-h-11" disabled={Boolean(blocked) || pending}
              aria-describedby={disabledReasonDescribedBy('tyre-disposal-blocked', reason)}>
              {t(form.consentType === 'VERBAL' ? 'inventory:tyreStorage.disposal.mark' : 'inventory:actions.dispose')}
            </Button>
            <DisabledReason id="tyre-disposal-blocked" reason={reason} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
