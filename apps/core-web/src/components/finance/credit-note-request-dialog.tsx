import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { Invoice } from '@/api/types'
import { useCreateCreditNoteRequest } from '@/api/credit-note-requests'
import { useInvoiceCreditContext } from '@/api/useCreditNotes'
import { CreditLinesFields, CreditPreview } from '@/components/finance/credit-lines-form-fields'
import { useCreditLinesForm } from '@/components/finance/use-credit-lines-form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { isCollectiveInvoice } from '@/features/actions/invoice-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'

/** AUT-2952: a service advisor names positions or amounts and a reason; accounting decides. */
export function CreditNoteRequestDialog({
  invoice,
  open,
  onOpenChange,
}: {
  invoice: Invoice
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const mutation = useCreateCreditNoteRequest()
  const { data: creditContext, isLoading } = useInvoiceCreditContext(open ? invoice.id : '')
  const form = useCreditLinesForm(invoice, open, creditContext)

  const submit = async () => {
    if (!form.guard.check()) return
    try {
      await mutation.mutateAsync({ invoiceId: invoice.id, payload: form.payload() })
      toast.success(t('creditNotes.requests.dialog.created'))
      onOpenChange(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('creditNotes.requests.dialog.failed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`max-w-2xl ${PHONE_TOUCH_CONTROLS}`} aria-describedby={undefined} fullScreenOnPhone>
        <DialogHeader>
          <DialogTitle>
            {t('creditNotes.requests.dialog.title', { invoiceNumber: invoice.invoice_number ?? '' })}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {isCollectiveInvoice(invoice) ? <p className="text-sm">{t('creditNotes.requests.dialog.billingErrorNote')}</p> : null}
          <CreditLinesFields
            invoice={invoice}
            form={form}
            isCreditContextLoading={isLoading}
            autoFocusReason
          />
        </div>
        <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
          <CreditPreview invoice={invoice} form={form} remainingLines={creditContext?.remainingLines} />
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={() => void submit()} disabled={mutation.isPending}>
              {mutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {t('creditNotes.requests.dialog.submit')}
            </Button>
          </DialogFooter>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
