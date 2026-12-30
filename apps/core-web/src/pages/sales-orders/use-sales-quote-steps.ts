import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { fetchSalesQuotePdf, useIsSalesQuoteStepRunning, useSalesQuoteStep } from '@/api/sales-quotes'
import type { SalesOrder } from '@/api/types'
import { useRecordActions, type PageAction, type PageStep } from '@/components/page/page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createSalesQuoteActions, type SalesQuoteActionContext } from '@/features/actions/sales-quote-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { triggerBlobDownload } from '@/lib/download'
import { isSalesQuoteExpired } from './sales-quote'
import { flushOrderEdits } from './sales-order-edit-flush'

export function useSalesQuoteRunContext(): SalesQuoteActionContext & { pending: boolean } {
  const { t, i18n } = useTranslation('sales')
  const { mutateAsync } = useSalesQuoteStep()
  // Header and bar each have their own run context; a step in one locks both.
  const pending = useIsSalesQuoteStepRunning()

  return useMemo(() => {
    const language = i18n.language?.startsWith('en') ? ('en' as const) : ('de' as const)
    /** Every step shows or locks the stored lines, so pending edits are saved first; a failed save stops it. */
    const attempt = async (order: SalesOrder, work: () => Promise<void>) => {
      try {
        if (!(await flushOrderEdits(order.id))) return
        await work()
      } catch (error: unknown) {
        toast.error(translateSalesApiError(t, error))
      }
    }
    return {
      pending,
      onPdf: (order) =>
        void attempt(order, async () => {
          triggerBlobDownload(await fetchSalesQuotePdf(order.id, language), `${order.order_number}.pdf`)
        }),
      onSend: (order) =>
        void attempt(order, async () => {
          // The mail is written in the customer's language, not in the seller's.
          const body = { language: order.customer.preferred_language ?? language }
          const { recipient } = await mutateAsync({ id: order.id, step: 'send', body })
          toast.success(t('orders.quote.sent', { email: recipient }))
        }),
      onConvert: (order) =>
        void attempt(order, async () => {
          const body = isSalesQuoteExpired(order) ? { acceptExpired: true } : {}
          await mutateAsync({ id: order.id, step: 'convert', body })
          toast.success(t('orders.quote.converted'))
        }),
      onReject: (order) =>
        void attempt(order, async () => {
          await mutateAsync({ id: order.id, step: 'reject' })
          toast.success(t('orders.quote.rejected'))
        }),
    }
  }, [t, i18n.language, mutateAsync, pending])
}

/**
 * Steps of a parts quote: the PDF, and in "⋯" mail and rejection. Converting it is the main action in the bar; Cmd+K
 * offers it from here. Nothing for an order. `editorBlocked`: the line editor is saving, failed or invalid, so nothing
 * goes out from this state.
 */
export function useSalesQuoteSteps(order: SalesOrder, editorBlocked = false): PageAction[] {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const context = useSalesQuoteRunContext()
  const busy = context.pending
  const { steps, convert } = useMemo(() => {
    const definitions = createSalesQuoteActions(t)
    const definition = (id: string) => definitions.find((action) => action.id === id)!
    const steps: PageStep<SalesOrder, SalesQuoteActionContext>[] = [
      { place: 'documents', action: definition(ENTITY_ACTION_IDS.salesQuotePdf), pending: editorBlocked },
      { place: 'more', action: definition(ENTITY_ACTION_IDS.salesQuoteSend), pending: editorBlocked, reasonOnPage: true },
      { place: 'more', action: definition(ENTITY_ACTION_IDS.salesQuoteReject), pending: editorBlocked },
    ]
    return { steps, convert: busy ? [] : [definition(ENTITY_ACTION_IDS.salesQuoteConvert)] }
  }, [t, busy, editorBlocked])
  usePublishCurrentRecordActions('sales_order', order, convert, context, access, order.order_number)
  return useRecordActions('sales_order', { record: order, context, steps, name: order.order_number, busy })
}
