import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { PrivacyControllerState } from '@/api/customer-privacy-declarations'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { translateEnumWithGenericFallback } from '@/lib/i18n'
import { viennaToday } from '@/lib/remaining-days'
import { consentKey, initialPaperForm, paperBlockedReason, paperFormData, type PaperForm, type PaperVersion } from './paper-signature-form'

type Props = {
  state: PrivacyControllerState
  busy: boolean
  onSave: (body: FormData) => void
  onClose: () => void
}

function ConsentBoxes({ version, granted, onToggle }: { version: PaperVersion | undefined; granted: ReadonlySet<string>; onToggle: (key: string) => void }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  if (!version || version.consents.length === 0) return null
  return (
    <fieldset className='space-y-1'>
      <legend className='text-sm font-medium'>{t('privacy.paper.consents')}</legend>
      {version.consents.map((consent) => {
        const key = consentKey(consent)
        const id = `paper-consent-${key}`
        return (
          <div key={key} className='flex min-h-11 items-center gap-3'>
            <Checkbox id={id} checked={granted.has(key)} onCheckedChange={() => onToggle(key)} />
            <Label htmlFor={id} className='min-w-0 break-words py-2 font-normal'>
              {translateEnumWithGenericFallback('consentPurpose', consent.purpose)} ({translateEnumWithGenericFallback('consentChannel', consent.channel)})
              <span className='block text-xs text-muted-foreground'>{consent.text}</span>
            </Label>
          </div>
        )
      })}
    </fieldset>
  )
}

/** "Papierunterschrift erfassen": mounted while open, so every opening starts empty. */
export function PaperSignatureDialog({ state, busy, onSave, onClose }: Props) {
  const { t } = useTranslation('customers')
  const [form, setForm] = useState<PaperForm>(() => initialPaperForm(state))
  const patch = (values: Partial<PaperForm>) => setForm((current) => ({ ...current, ...values }))
  const version = state.paperVersions.find((candidate) => candidate.templateVersionId === form.templateVersionId)
  const blocked = paperBlockedReason(form)
  const reason = blocked ? t(`privacy.paper.blocked.${blocked}`) : undefined
  const toggle = (key: string) => {
    const granted = new Set(form.granted)
    if (!granted.delete(key)) granted.add(key)
    patch({ granted })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!blocked) onSave(paperFormData(state.controllerLegalEntityId, form, version))
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent aria-describedby={undefined}>
        <form onSubmit={guardDateSubmit(submit)} noValidate autoComplete='off'>
          <DialogHeader>
            <DialogTitle>{t('privacy.actions.paper')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='paper-version'>{t('privacy.paper.version')}</Label>
              {/* Another version has other boxes, so ticks do not carry over. */}
              <Select value={form.templateVersionId} onValueChange={(templateVersionId) => patch({ templateVersionId, granted: new Set() })}>
                <SelectTrigger id='paper-version' className='min-h-11'><SelectValue /></SelectTrigger>
                <SelectContent>
                  {state.paperVersions.map((candidate) => (
                    <SelectItem key={candidate.templateVersionId} value={candidate.templateVersionId}>{candidate.noticeTextVersion}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='space-y-2'>
              <Label htmlFor='paper-date' className={REQUIRED_LABEL_CLASS}>{t('privacy.paper.date')}</Label>
              <DateField id='paper-date' required value={form.signedOn} maxDate={viennaToday()} onChange={(signedOn) => patch({ signedOn })} />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='paper-file' className={REQUIRED_LABEL_CLASS}>{t('privacy.paper.file')}</Label>
              <Input id='paper-file' type='file' accept='application/pdf,image/jpeg,image/png' className='min-h-11' aria-required='true' onChange={(event) => patch({ file: event.target.files?.[0] ?? null })} />
            </div>
            <ConsentBoxes version={version} granted={form.granted} onToggle={toggle} />
          </div>
          <DialogFooter className='flex-col items-stretch gap-1 sm:flex-col sm:items-end'>
            <Button type='submit' className='min-h-11' disabled={Boolean(reason) || busy} aria-describedby={disabledReasonDescribedBy('paper-save-reason', reason)}>
              {t('privacy.paper.save')}
            </Button>
            <DisabledReason id='paper-save-reason' reason={reason} className='sm:text-right' />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
