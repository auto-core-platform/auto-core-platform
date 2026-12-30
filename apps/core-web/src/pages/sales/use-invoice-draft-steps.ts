import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { Invoice } from '@/api/types'
import { useRecordActions, type PageAction, type PageStep } from '@/components/page/page-actions'
import { invoiceDiscardDraftAction, invoiceFinalizeAction, invoicePreviewAction } from '@/features/actions/invoice-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatInvoiceNumber } from '@/lib/format/display'
import { isFreeInvoice } from './free-invoice'
import { useDiscardSalesDraft } from './useDiscardSalesDraft'

export interface InvoiceDraftStepState {
  /** Why the draft cannot be issued now. */
  reason: string | null
  /** The order behind the draft is still loading, so it is not known whether it may be issued. */
  unknown: boolean
  isIssuing: boolean
  isPreviewBusy: boolean
  onIssue: () => void
  /** Saves the draft, then shows the customer document. */
  onPreview: () => void
  /** Drops the waiting autosave so it cannot write to the discarded draft. */
  onBeforeDiscard: () => void
}

type Context = { openFinalize: () => void; onOpenPreview: () => void; onDiscardDraft: (draft: { id: string }) => void }

/** Issue, preview and discard of a draft, on the page and in Cmd+K. */
export function useInvoiceDraftSteps(invoice: Invoice, state: InvoiceDraftStepState): PageAction[] {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const { discard, isPending: isDiscarding } = useDiscardSalesDraft(
    // AUT-3333: a free draft has no order to return to.
    () => void navigate(isFreeInvoice(invoice) ? APP_ROUTE_PATHS.salesInvoices : APP_ROUTE_PATHS.salesOrderDetail.replace(':id', invoice.sales_order_id ?? ''), { replace: true }),
  )
  const openFinalize = useStableRun(state.onIssue)
  const onOpenPreview = useStableRun(state.onPreview)
  const onDiscardDraft = useStableRun((draft: { id: string }) => {
    state.onBeforeDiscard()
    void discard(draft)
  })
  const context = useMemo<Context>(() => ({ openFinalize, onOpenPreview, onDiscardDraft }), [openFinalize, onOpenPreview, onDiscardDraft])
  const { reason, unknown, isIssuing, isPreviewBusy } = state
  const steps = useMemo<PageStep<Invoice, Context>[]>(
    () => [
      { place: 'main', action: invoiceFinalizeAction(t), reason, unknown, loading: isIssuing },
      { place: 'beside', action: invoicePreviewAction(t), loading: isPreviewBusy },
      { place: 'more', action: invoiceDiscardDraftAction(t), loading: isDiscarding },
    ],
    [t, reason, unknown, isIssuing, isPreviewBusy, isDiscarding],
  )
  return useRecordActions('invoice', { record: invoice, context, steps, name: formatInvoiceNumber(invoice) })
}
