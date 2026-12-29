import { useState } from 'react'
import { Phone } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { WorkshopTask } from '@/api/types'
import type { FindingPhonePreview } from '@/api/workshop-finding-phone'
import { contactHref, hasPhoneDigits } from '@/components/contact/contact-href'
import type { WorkshopMechanicFinding } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { usePhoneAnswer } from '@/components/workshop/usePhoneAnswer'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { PhoneAnswer } from '@/features/workshop/finding-phone-answer'
import {
  advisorChannelOptions,
  formatEstimateMoney,
  type AdvisorChannel,
} from '@/features/workshop/workshop-estimate-decision'

const ANSWERS: PhoneAnswer[] = ['YES', 'NO', 'NOT_REACHED']

export interface PhoneAnswerDialogProps {
  orderId: string
  finding: WorkshopMechanicFinding
  task: WorkshopTask | undefined
  onClose: () => void
}

/** AUT-4737: the customer's answer to extra work on the phone, recorded from the finding. */
export function PhoneAnswerDialog(props: PhoneAnswerDialogProps) {
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className='sm:max-w-lg'>
        <PhoneAnswerForm {...props} />
      </DialogContent>
    </Dialog>
  )
}

function PhoneAnswerForm({ orderId, finding, task, onClose }: PhoneAnswerDialogProps) {
  const { t } = useTranslation('workshop')
  const form = usePhoneAnswer({ orderId, finding, task, onDone: onClose })
  const { values, set, preview, blocker, busy, error } = form
  const reason = blocker ? t(`phoneAnswer.blocked.${blocker}`) : null

  return (
    <form
      className='space-y-4'
      onSubmit={(event) => {
        event.preventDefault()
        void form.submit()
      }}
    >
      <DialogHeader>
        <DialogTitle>{t('phoneAnswer.title')}</DialogTitle>
        <DialogDescription className='sr-only'>{t('phoneAnswer.title')}</DialogDescription>
      </DialogHeader>

      <FindingSummary finding={finding} />
      <PreviewSummary preview={preview.data} failed={preview.isError} message={form.previewError} />

      <ToggleGroup
        type='single'
        variant='outline'
        className='grid grid-cols-3'
        aria-label={t('phoneAnswer.answer')}
        value={values.answer}
        onValueChange={(value) => set({ answer: value as PhoneAnswer | '' })}
      >
        {ANSWERS.map((answer) => (
          <ToggleGroupItem key={answer} value={answer} className='min-h-11' data-dialog-autofocus={answer === 'YES' || undefined}>
            {t(`phoneAnswer.answers.${answer}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {(values.answer === 'YES' || values.answer === 'NO') && (
        <AnswerDetails form={form} />
      )}

      {error && (
        <Alert variant='destructive' role='alert'>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <DialogFooter>
        <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onClose} disabled={busy}>
          {t('phoneAnswer.cancel')}
        </Button>
        <div className='space-y-1'>
          <Button
            type='submit'
            className='min-h-11 w-full'
            disabled={blocker !== null || busy}
            aria-describedby={disabledReasonDescribedBy('phone-answer-blocked', reason)}
          >
            {t(values.answer === 'NOT_REACHED' ? 'phoneAnswer.saveCallback' : 'phoneAnswer.save')}
          </Button>
          <DisabledReason id='phone-answer-blocked' reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}

function FindingSummary({ finding }: { finding: WorkshopMechanicFinding }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-2'>
      <p className='whitespace-pre-wrap break-words text-sm font-medium'>{finding.finding_text}</p>
      {finding.media.length > 0 && (
        <ul className='flex flex-wrap gap-2'>
          {finding.media.map((item) =>
            item.mime_type.startsWith('image/') && item.read_url ? (
              <li key={item.id}>
                <a href={item.read_url} target='_blank' rel='noreferrer'>
                  <img src={item.read_url} alt={item.caption ?? t('phoneAnswer.photo')} className='h-24 w-24 rounded-md object-cover' />
                </a>
              </li>
            ) : null,
          )}
        </ul>
      )}
    </div>
  )
}

/** Who to call, and what the extra work costs, all gross. */
function PreviewSummary({ preview, failed, message }: { preview: FindingPhonePreview | undefined; failed: boolean; message: string | null }) {
  const { t } = useTranslation('workshop')
  if (failed) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {message}
      </p>
    )
  }
  if (!preview) return <p role='status' className='text-sm text-muted-foreground'>{t('phoneAnswer.loading')}</p>
  const phone = preview.approver_phone ?? ''
  return (
    <div className='space-y-2 rounded-md border p-3 text-sm'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='font-medium' data-testid='phone-answer-approver'>{preview.approver_name}</span>
        {hasPhoneDigits(phone) ? (
          <Button variant='outline' className='min-h-11' asChild>
            <a href={contactHref('phone', phone)}>
              <Phone className='mr-2 h-4 w-4' aria-hidden='true' />
              {phone}
            </a>
          </Button>
        ) : (
          <span className='text-muted-foreground'>{t('phoneAnswer.noPhone')}</span>
        )}
      </div>
      <dl className='grid grid-cols-[1fr_auto] gap-x-4 gap-y-1' data-testid='phone-answer-totals'>
        <dt>{t('phoneAnswer.extra')}</dt>
        <dd className='text-right tabular-nums'>{formatEstimateMoney(preview.extra_gross)}</dd>
        <dt>{t('phoneAnswer.oldTotal')}</dt>
        <dd className='text-right tabular-nums'>{formatEstimateMoney(preview.current_total_gross)}</dd>
        <dt className='font-semibold'>{t('phoneAnswer.newTotal')}</dt>
        <dd className='text-right font-semibold tabular-nums'>{formatEstimateMoney(preview.new_total_gross)}</dd>
      </dl>
    </div>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className='space-y-1'>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

/** Name, time, channel and amount, filled in and changeable; the note is optional. */
function AnswerDetails({ form }: { form: ReturnType<typeof usePhoneAnswer> }) {
  const { t } = useTranslation('workshop')
  const { values, set, preview } = form
  const [openedAt] = useState(() => localDateTime(new Date()))
  const yes = values.answer === 'YES'
  return (
    <div className='space-y-3'>
      <div className='grid gap-3 sm:grid-cols-2'>
        <Field id='phone-answer-name' label={t('phoneAnswer.name')}>
          <Input id='phone-answer-name' className='h-11' value={values.name} onChange={(event) => set({ name: event.target.value })} />
        </Field>
        <Field id='phone-answer-at' label={t('phoneAnswer.time')}>
          <Input
            id='phone-answer-at'
            type='datetime-local'
            className='h-11'
            value={values.decidedAt || openedAt}
            onChange={(event) => set({ decidedAt: event.target.value })}
          />
        </Field>
        {yes && (
          <>
            <Field id='phone-answer-channel' label={t('phoneAnswer.channel')}>
              <Select value={values.channel} onValueChange={(value) => set({ channel: value as AdvisorChannel })}>
                <SelectTrigger id='phone-answer-channel' className='h-11'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {advisorChannelOptions().map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id='phone-answer-amount' label={t('phoneAnswer.amount')}>
              <Input
                id='phone-answer-amount'
                className='h-11'
                inputMode='decimal'
                value={values.amount}
                onChange={(event) => set({ amount: event.target.value })}
              />
            </Field>
          </>
        )}
        {yes && preview.data?.approval_number_required && (
          <Field id='phone-answer-approval' label={`${t('phoneAnswer.approvalNumber')} *`}>
            <Input
              id='phone-answer-approval'
              className='h-11'
              aria-required
              value={values.approvalNumber}
              onChange={(event) => set({ approvalNumber: event.target.value })}
            />
          </Field>
        )}
      </div>
      <Field id='phone-answer-note' label={t('phoneAnswer.note')}>
        <Textarea id='phone-answer-note' value={values.note} maxLength={400} onChange={(event) => set({ note: event.target.value })} />
      </Field>
      {yes && preview.data?.task_waiting && (
        <label htmlFor='phone-answer-resume' className='flex min-h-11 items-center gap-3 text-sm'>
          <Checkbox
            id='phone-answer-resume'
            className='h-6 w-6'
            checked={values.resumeTask}
            onCheckedChange={(value) => set({ resumeTask: value === true })}
          />
          <span>{t('phoneAnswer.resume')}</span>
        </label>
      )}
    </div>
  )
}

/** The local time as a `datetime-local` value. */
function localDateTime(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
