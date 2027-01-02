import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { generateAndDownloadInvoicePdf } from '@/api/invoices'
import type { Invoice } from '@/api/types'
import { invoicePrintAction } from '@/features/actions/invoice-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { printPdf } from '@/features/workshop/check-in/print-pdf'
import { getErrorMessage } from '@/lib/error-utils'
import { InvoiceSendDialog } from '@/pages/sales/InvoiceSendDialog'
import { useInvoiceSend } from '@/pages/sales/use-invoice-send'
import type { WorkshopOrderCheckoutStep } from '../hooks/useWorkshopOrderCheckout'

const ISSUED_STATUSES = new Set(['FINALIZED', 'ISSUED', 'PAID'])

const BUTTON_CLASS = 'flex-1 max-md:min-h-11 md:h-10 md:flex-none pointer-coarse:min-h-11'

type Props = {
  orderId: string
  invoice: Invoice | null | undefined
  /** Null while the main button of the footer already takes the payment. */
  payStep: WorkshopOrderCheckoutStep | null
}

/** AUT-4065: print, mail and payment of the issued invoice, without leaving the order. */
export function IssuedInvoiceActions({ invoice, ...props }: Props) {
  const access = useAccess()
  if (!invoice || !ISSUED_STATUSES.has(invoice.status)) return null
  return <IssuedInvoiceRow key={invoice.id} invoice={invoice} access={access} {...props} />
}

/** One print run at a time; a touch device needs the call inside the click. */
function useInvoicePrint(invoice: Invoice) {
  const { t } = useTranslation('sales')
  const [printing, setPrinting] = useState(false)
  const { id, invoice_number: number } = invoice
  const print = useCallback(async () => {
    setPrinting(true)
    try {
      const fileName = `invoice-${number || id}`.replace(/[^a-z0-9]/gi, '_').toLowerCase()
      await printPdf(() => generateAndDownloadInvoicePdf(id, { readFirst: true }), `${fileName}.pdf`)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('invoices.detail.pdfError')))
    } finally {
      setPrinting(false)
    }
  }, [id, number, t])
  return { printing, print }
}

function IssuedInvoiceRow({ orderId, invoice, payStep, access }: Omit<Props, 'invoice'> & { invoice: Invoice; access: Access }) {
  const { t } = useTranslation('sales')
  const { printing, print } = useInvoicePrint(invoice)
  const send = useInvoiceSend(invoice, access)
  const { open: onSend } = send
  const printAction = useMemo(() => invoicePrintAction(t), [t])
  const record = useMemo(() => ({ id: orderId, status: invoice.status }), [orderId, invoice.status])
  const context = useMemo(() => ({ onPrint: () => void print(), onSend }), [print, onSend])
  const definitions = useMemo(
    () => (printing ? [send.action] : [printAction, send.action]),
    [printing, printAction, send.action],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, invoice.invoice_number ?? '')

  return (
    <div className='mt-2 flex flex-wrap gap-2 md:mt-0 md:justify-end' data-testid='issued-invoice-actions'>
      <RegistryActionButton
        action={printAction}
        record={record}
        runContext={context}
        access={access}
        loading={printing}
        className={BUTTON_CLASS}
      />
      <RegistryActionButton
        action={send.action}
        record={record}
        runContext={context}
        access={access}
        label={t('invoices.detail.mail')}
        className={BUTTON_CLASS}
      />
      {payStep?.offered ? (
        <RegistryActionButton
          action={payStep.action}
          record={payStep.record}
          runContext={payStep.context}
          access={payStep.access}
          showIcon={false}
          className={BUTTON_CLASS}
        />
      ) : null}
      <InvoiceSendDialog invoice={invoice} access={access} open={send.isOpen} onClose={send.close} />
    </div>
  )
}
