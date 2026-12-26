import { useState } from 'react'
import { toast } from 'sonner'
import {
  useCancellationPreview,
  useRequestPartCancellation,
  type PartCancellationEntry,
  type PartCancellationPreview,
  type PartCancelMethod,
} from '@/api/part-cancellations'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RunActionButton } from '@/features/actions/RunActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { usePartCancelTexts } from './use-part-cancel-texts'

const METHODS: PartCancelMethod[] = ['EMAIL', 'TEXT', 'PHONE']

interface Draft {
  method: PartCancelMethod
  recipient: string
  contact: string
}

type Change = (patch: Partial<Draft>) => void

function missingKey({ method, recipient, contact }: Draft) {
  if (method === 'EMAIL' && !recipient.trim()) return 'partCancel.recipientMissing' as const
  if (method === 'PHONE' && !contact.trim()) return 'partCancel.contactMissing' as const
  return null
}

function requestBody(itemId: string, { method, recipient, contact }: Draft) {
  return {
    purchaseOrderItemIds: [itemId],
    method,
    ...(method === 'EMAIL' ? { recipientEmail: recipient.trim() } : {}),
    ...(method === 'PHONE' ? { contactName: contact.trim() } : {}),
  }
}

function EmailFields({ draft, onChange }: { draft: Draft; onChange: Change }) {
  const { t } = usePartCancelTexts()
  return (
    <div className="space-y-1">
      <Label htmlFor="part-cancel-recipient" className={REQUIRED_LABEL_CLASS}>{t('partCancel.recipient')}</Label>
      <Input id="part-cancel-recipient" type="email" aria-required="true" className="min-h-11" value={draft.recipient} onChange={(event) => onChange({ recipient: event.target.value })} />
    </div>
  )
}

function CopyText({ text }: { text: string }) {
  const { t, actions } = usePartCancelTexts()
  const copy = () => {
    void navigator.clipboard.writeText(text).then(
      () => toast.success(t('partCancel.copied')),
      () => toast.error(t('partCancel.copyFailed')),
    )
  }
  return (
    <div className="space-y-2">
      <Label htmlFor="part-cancel-text">{t('partCancel.text')}</Label>
      <Textarea id="part-cancel-text" readOnly rows={8} value={text} />
      <RunActionButton action={actions.copy} variant="outline" onRun={copy} />
    </div>
  )
}

function PhoneFields({ draft, phone, onChange }: { draft: Draft; phone: string | null | undefined; onChange: Change }) {
  const { t } = usePartCancelTexts()
  return (
    <div className="space-y-1">
      <Label htmlFor="part-cancel-contact" className={REQUIRED_LABEL_CLASS}>{t('partCancel.contact')}</Label>
      <Input id="part-cancel-contact" aria-required="true" maxLength={120} className="min-h-11" value={draft.contact} onChange={(event) => onChange({ contact: event.target.value })} />
      {phone ? (
        <a href={`tel:${phone}`} className="inline-flex min-h-11 items-center text-primary hover:underline">{phone}</a>
      ) : null}
    </div>
  )
}

function MethodFields({ draft, preview, onChange }: { draft: Draft; preview: PartCancellationPreview; onChange: Change }) {
  if (draft.method === 'EMAIL') return <EmailFields draft={draft} onChange={onChange} />
  if (draft.method === 'TEXT') return <CopyText text={preview.text} />
  return <PhoneFields draft={draft} phone={preview.phone} onChange={onChange} />
}

function RequestForm({ itemId, preview, onDone }: { itemId: string; preview: PartCancellationPreview; onDone: () => void }) {
  const { t, actions } = usePartCancelTexts()
  const request = useRequestPartCancellation()
  const [draft, setDraft] = useState<Draft>({ method: preview.suggestedMethod, recipient: preview.recipientEmail ?? '', contact: '' })
  const change: Change = (patch) => setDraft((current) => ({ ...current, ...patch }))
  const missing = missingKey(draft)
  const reason = missing ? t(missing) : null

  const submit = () => {
    request.mutate(requestBody(itemId, draft), {
      onSuccess: () => {
        toast.success(t('partCancel.requested'))
        onDone()
      },
      onError: (error) => toast.error(getErrorMessage(error, t('partCancel.saveFailed'))),
    })
  }

  return (
    <div className="space-y-4">
      <ToggleGroup
        type="single"
        variant="outline"
        value={draft.method}
        onValueChange={(next) => next && change({ method: next as PartCancelMethod })}
        aria-label={t('partCancel.methodLabel')}
        className="flex-wrap justify-start"
      >
        {METHODS.map((value) => (
          <ToggleGroupItem key={value} value={value} className="min-h-11">
            {t(`partCancel.method.${value}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <MethodFields draft={draft} preview={preview} onChange={change} />
      <DialogFooter>
        <div className="flex flex-col items-stretch gap-1 sm:items-end">
          <RunActionButton
            action={actions.send}
            variant="default"
            enabled={!reason && !request.isPending}
            aria-describedby={disabledReasonDescribedBy('part-cancel-send-reason', reason)}
            onRun={submit}
          />
          <DisabledReason id="part-cancel-send-reason" reason={reason} />
        </div>
      </DialogFooter>
    </div>
  )
}

function RequestContent({ entry, itemId, onDone }: { entry: PartCancellationEntry; itemId: string; onDone: () => void }) {
  const { t } = usePartCancelTexts()
  const preview = useCancellationPreview([itemId])
  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{t('partCancel.requestTitle', { number: entry.purchaseOrderNumber })}</DialogTitle>
      </DialogHeader>
      <p className="break-words text-sm">{entry.quantity} × {entry.partLabel} · {entry.supplierName}</p>
      {preview.isError ? <p role="alert" className="text-sm text-destructive">{t('partCancel.loadFailed')}</p> : null}
      {preview.isLoading ? <p role="status" className="text-sm text-muted-foreground">{t('partCancel.loading')}</p> : null}
      {preview.data ? <RequestForm itemId={itemId} preview={preview.data} onDone={onDone} /> : null}
    </DialogContent>
  )
}

/** Step one of cancelling a sent line: e-mail with PDF, text for the portal, or a phone call. */
export function RequestDialog({ entry, onClose }: { entry: PartCancellationEntry | null; onClose: () => void }) {
  if (!entry?.purchaseOrderItemId) return null
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <RequestContent entry={entry} itemId={entry.purchaseOrderItemId} onDone={onClose} />
    </Dialog>
  )
}
