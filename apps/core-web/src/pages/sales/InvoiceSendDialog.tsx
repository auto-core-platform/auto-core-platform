import { useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { can, type Access } from '@/access/access'
import { useInvoiceDeliveries, type InvoiceDeliveryDraft } from '@/api/invoice-deliveries'
import type { Invoice } from '@/api/types'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { isValidEmail } from '@/lib/legal-entity-seller-validation'
import { useInvoiceSendSubmit } from './use-invoice-send-submit'

const REASON_ID = 'invoice-send-reason'

function blockedKey(draft: InvoiceDeliveryDraft, email: string) {
  if (draft.eInvoice) return 'invoices.delivery.dialog.eInvoice' as const
  return isValidEmail(email.trim()) ? null : ('invoices.delivery.dialog.emailMissing' as const)
}

interface SendFormProps {
  invoice: Invoice
  draft: InvoiceDeliveryDraft
  access: Access
  onClose: () => void
}

function SendForm({ invoice, draft, access, onClose }: SendFormProps) {
  const { t } = useTranslation('sales')
  const [email, setEmail] = useState(draft.recipientEmail ?? '')
  const [message, setMessage] = useState(draft.message)
  const [saveEmail, setSaveEmail] = useState(false)
  const { submit, isPending } = useInvoiceSendSubmit(invoice, onClose)
  const offerSave = !draft.recipientEmail && !draft.eInvoice && can(access, 'customer.update')
  const reasonKey = blockedKey(draft, email)
  const reason = reasonKey ? t(reasonKey) : null

  const send = (event: MouseEvent) => {
    // The second click of a double click: a fast failure has already re-enabled the button.
    if (event.detail > 1) return
    const recipientEmail = email.trim()
    void submit({ channel: 'EMAIL', recipientEmail, message }, offerSave && saveEmail ? recipientEmail : null)
  }
  const handOver = (event: MouseEvent) => {
    if (event.detail > 1) return
    void submit({ channel: 'HANDED_OVER' }, null)
  }

  return (
    <>
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="invoice-send-email" className={REQUIRED_LABEL_CLASS}>
            {t('invoices.delivery.dialog.email')}
          </Label>
          <Input
            id="invoice-send-email"
            type="email"
            inputMode="email"
            autoComplete="off"
            aria-required="true"
            className="max-sm:min-h-11"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        {offerSave ? (
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox id="invoice-send-save-email" checked={saveEmail} onCheckedChange={(next) => setSaveEmail(next === true)} />
            <Label htmlFor="invoice-send-save-email">{t('invoices.delivery.dialog.saveEmail')}</Label>
          </div>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor="invoice-send-message">{t('invoices.delivery.dialog.message')}</Label>
          <Textarea id="invoice-send-message" rows={6} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} />
        </div>
        <p className="break-all text-sm text-muted-foreground">
          {t('invoices.delivery.dialog.attachment', { name: draft.attachmentName })}
        </p>
      </div>
      <DialogFooter className="gap-2 max-sm:flex-col sm:items-start">
        <Button type="button" variant="outline" className="min-h-11" disabled={isPending} onClick={handOver}>
          {t('invoices.delivery.dialog.handedOver')}
        </Button>
        <div className="flex flex-col gap-1">
          <SubmitButtonPending
            pending={isPending}
            label={t('invoices.delivery.send')}
            className="min-h-11"
            disabled={Boolean(reason)}
            describedBy={disabledReasonDescribedBy(REASON_ID, reason)}
            onClick={send}
          />
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </DialogFooter>
    </>
  )
}

/** Loads the recipient and text first, so the form starts filled. */
function SendBody({ invoice, access, onClose }: Omit<SendFormProps, 'draft'>) {
  const { t } = useTranslation('sales')
  const { data, isError, refetch } = useInvoiceDeliveries(invoice.id)
  if (data?.draft) return <SendForm invoice={invoice} draft={data.draft} access={access} onClose={onClose} />
  if (!isError) return <p className="text-sm text-muted-foreground">{t('invoices.delivery.history.loading')}</p>
  return (
    <div className="space-y-2" role="alert">
      <p className="text-sm text-destructive">{t('invoices.delivery.history.loadFailed')}</p>
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => void refetch()}>
        {t('invoices.delivery.history.retry')}
      </Button>
    </div>
  )
}

export function InvoiceSendDialog({
  invoice,
  access,
  open,
  onClose,
}: {
  invoice: Invoice
  access: Access
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation('sales')
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('invoices.delivery.dialog.title', { number: invoice.invoice_number ?? '' })}</DialogTitle>
          <DialogDescription className="sr-only">{t('invoices.delivery.dialog.description')}</DialogDescription>
        </DialogHeader>
        <SendBody invoice={invoice} access={access} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}
