import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { useCancellationDraft, useRequestCancellation, type PartCancellation, type PartCancellationRequest } from '@/api/part-cancellations'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { getErrorMessage } from '@/lib/error-utils'
import { useCancellationTexts } from './use-cancellation-texts'

type Channel = PartCancellationRequest['channel']
const CHANNELS: readonly Channel[] = ['EMAIL', 'PORTAL', 'PHONE']

interface Fields {
  channel: Channel
  email: string
  contact: string
  reason: string
}

/** What keeps "Storno angefragt" from being recorded, as a key of the short reason under the button. */
function missingField({ channel, email, contact, reason }: Fields, askReason: boolean) {
  if (askReason && !reason.trim()) return 'partCancellation.reasonMissing' as const
  if (channel === 'EMAIL' && !email.trim()) return 'partCancellation.emailMissing' as const
  if (channel === 'PHONE' && !contact.trim()) return 'partCancellation.contactMissing' as const
  return null
}

function requestBody({ channel, email, contact, reason }: Fields, language: 'de' | 'en'): PartCancellationRequest {
  return {
    channel,
    language,
    ...(reason.trim() ? { reason: reason.trim() } : {}),
    ...(channel === 'EMAIL' ? { recipientEmail: email.trim() } : {}),
    ...(channel === 'PHONE' ? { contactName: contact.trim() } : {}),
  }
}

function ChannelFields({ fields, text, onChange }: { fields: Fields; text: string; onChange: (patch: Partial<Fields>) => void }) {
  const { t } = useCancellationTexts()
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => toast.success(t('partCancellation.copied')))
  }
  if (fields.channel === 'EMAIL') {
    return (
      <div className="space-y-1">
        <Label htmlFor="cancellation-email" className={REQUIRED_LABEL_CLASS}>{t('partCancellation.email')}</Label>
        <Input id="cancellation-email" type="email" aria-required="true" className="min-h-11" value={fields.email} onChange={(event) => onChange({ email: event.target.value })} />
        <p className="text-xs text-muted-foreground">{t('partCancellation.pdfAttached')}</p>
      </div>
    )
  }
  if (fields.channel === 'PHONE') {
    return (
      <div className="space-y-1">
        <Label htmlFor="cancellation-contact" className={REQUIRED_LABEL_CLASS}>{t('partCancellation.contact')}</Label>
        <Input id="cancellation-contact" aria-required="true" className="min-h-11" value={fields.contact} onChange={(event) => onChange({ contact: event.target.value })} />
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <Label htmlFor="cancellation-text">{t('partCancellation.portalText')}</Label>
      <Textarea id="cancellation-text" readOnly rows={7} value={text} />
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={copy}>
        {t('partCancellation.copy')}
      </Button>
    </div>
  )
}

function ReasonField({ value, onChange }: { value: string; onChange: (reason: string) => void }) {
  const { t } = useCancellationTexts()
  return (
    <div className="space-y-1">
      <Label htmlFor="cancellation-reason" className={REQUIRED_LABEL_CLASS}>{t('partCancellation.reason')}</Label>
      <Input id="cancellation-reason" aria-required="true" maxLength={500} className="min-h-11" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

function RequestForm({ entry, initial, text, language, askReason, onDone }: {
  entry: PartCancellation
  initial: Fields
  text: string
  language: 'de' | 'en'
  askReason: boolean
  onDone: () => void
}) {
  const { t } = useCancellationTexts()
  const [fields, setFields] = useState(initial)
  const request = useRequestCancellation()
  const missing = missingField(fields, askReason)
  const reason = missing ? t(missing) : null
  const change = (patch: Partial<Fields>) => setFields((previous) => ({ ...previous, ...patch }))

  const submit = (event: FormEvent) => {
    event.preventDefault()
    request.mutate(
      { id: entry.purchaseOrderItemId, ...requestBody(fields, language) },
      {
        onSuccess: () => {
          toast.success(t('partCancellation.requested'))
          onDone()
        },
        onError: (error) => toast.error(getErrorMessage(error, t('partCancellation.saveFailed'))),
      },
    )
  }

  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <ToggleGroup
        type="single"
        variant="outline"
        value={fields.channel}
        onValueChange={(next) => next && change({ channel: next as Channel })}
        aria-label={t('partCancellation.channelLabel')}
        className="flex-wrap justify-start"
      >
        {CHANNELS.map((channel) => (
          <ToggleGroupItem key={channel} value={channel} className="min-h-11">{t(`partCancellation.channel.${channel}`)}</ToggleGroupItem>
        ))}
      </ToggleGroup>
      {askReason ? <ReasonField value={fields.reason} onChange={(next) => change({ reason: next })} /> : null}
      <ChannelFields fields={fields} text={text} onChange={change} />
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onDone}>
          {t('partCancellation.back')}
        </Button>
        <div className="flex flex-col items-stretch gap-1 sm:items-end">
          <Button type="submit" className="min-h-11" disabled={Boolean(reason) || request.isPending} aria-describedby={disabledReasonDescribedBy('cancellation-request-reason', reason)}>
            {t(fields.channel === 'EMAIL' ? 'partCancellation.send' : 'partCancellation.markRequested')}
          </Button>
          <DisabledReason id="cancellation-request-reason" reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}

/** Step one of the cancellation: the request goes the way the brand is ordered. */
export function RequestCancellationForm({ entry, askReason = false, onDone }: {
  entry: PartCancellation
  askReason?: boolean
  onDone: () => void
}) {
  const { t, i18n } = useCancellationTexts()
  const language = i18n.language.startsWith('en') ? 'en' : 'de'
  const draft = useCancellationDraft(entry.purchaseOrderItemId, language)
  if (draft.isError) return <p role="alert" className="text-sm text-destructive">{t('partCancellation.loadFailed')}</p>
  if (!draft.data) return <Skeleton className="h-40 w-full" />
  return (
    <RequestForm
      entry={entry}
      initial={{ channel: draft.data.channel, email: draft.data.recipientEmail ?? '', contact: '', reason: '' }}
      askReason={askReason}
      text={draft.data.text}
      language={language}
      onDone={onDone}
    />
  )
}
