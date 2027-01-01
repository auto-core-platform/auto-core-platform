import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  useIssueCollectiveInvoice,
  type CollectivePreviewPart,
  type CollectiveInvoiceSelection,
  type IssueCollectiveInvoiceRequest,
} from '@/api/collective-invoice'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { isUnclearAnswer } from '@/lib/unclear-answer'

/** `partsLeft`: further invoices of the same month when this one is issued. */
type OpenedPart = { part: CollectivePreviewPart; partsLeft: number }
type SentPart = OpenedPart & { request: IssueCollectiveInvoiceRequest }
type IssueOverrides = Pick<IssueCollectiveInvoiceRequest, 'overrideCustomerBlock' | 'blockOverrideReason' | 'payerReferenceOverrideReason'>

/**
 * Confirms and issues one part at a time. The page keeps a request without a clear answer, also while the dialog is closed
 * and after the preview changed: the same request with the same key is sent again, and until then nothing else is issued.
 */
export function useCollectiveInvoiceIssue(selection: CollectiveInvoiceSelection) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const { mutateAsync, isPending } = useIssueCollectiveInvoice()
  const [opened, setOpened] = useState<OpenedPart | null>(null)
  const [unclear, setUnclear] = useState<SentPart | null>(null)
  const sendingRef = useRef(false)

  const send = async (sent: SentPart) => {
    try {
      const invoice = await mutateAsync(sent.request)
      const number = invoice.invoice_number
      setUnclear(null)
      setOpened(null)
      toast.success(
        sent.partsLeft > 0 ? t('invoices.collective.doneMore', { number, count: sent.partsLeft }) : t('invoices.collective.done', { number }),
      )
      navigate(APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', invoice.id))
    } catch (error: unknown) {
      const isUnclear = isUnclearAnswer(error, unclear !== null, 'COLLECTIVE_INVOICE_CONCURRENT')
      setUnclear(isUnclear ? sent : null)
      toast.error(translateSalesApiError(t, error))
      // Any other refusal: the preview is loaded again and shows what changed. Only a new click sends it, with a new key.
      if (!isUnclear) setOpened(null)
    }
  }

  const submit = async (override?: IssueOverrides) => {
    if (!opened || sendingRef.current) return
    sendingRef.current = true
    try {
      await send(
        unclear ?? {
          ...opened,
          request: { ...selection, fingerprint: opened.part.fingerprint, ...override, idempotencyKey: crypto.randomUUID() },
        },
      )
    } finally {
      sendingRef.current = false
    }
  }

  return {
    opened,
    isUnclear: unclear !== null,
    isPending,
    open: (part: CollectivePreviewPart, partsLeft: number) => setOpened({ part, partsLeft }),
    openUnclear: () => setOpened(unclear),
    close: () => setOpened(null),
    submit,
  }
}

export type CollectiveInvoiceIssue = ReturnType<typeof useCollectiveInvoiceIssue>
