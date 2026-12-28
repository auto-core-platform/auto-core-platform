import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { fetchSalesQuotePdf, useSalesQuoteStep } from '@/api/sales-quotes'
import type { SalesOrder } from '@/api/types'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { canSendSalesQuote, createSalesQuoteActions, type SalesQuoteActionContext } from '@/features/actions/sales-quote-actions'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { triggerBlobDownload } from '@/lib/download'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { menuEntry, SalesOrderMoreMenu } from './SalesOrderMoreMenu'
import { isSalesQuoteExpired } from './sales-quote'
import { flushOrderEdits } from './sales-order-edit-flush'

function useSalesQuoteRunContext(): SalesQuoteActionContext & { pending: boolean } {
  const { t, i18n } = useTranslation('sales')
  const { mutateAsync, isPending } = useSalesQuoteStep()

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
      pending: isPending,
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
  }, [t, i18n.language, mutateAsync, isPending])
}

/** Why the quote cannot be mailed, if it cannot. */
function sendBlockReason(order: SalesOrder) {
  if (order.status !== 'QUOTE' || canSendSalesQuote(order)) return null
  return isSalesQuoteExpired(order) ? ('orders.quote.sendExpired' as const) : ('orders.quote.sendNoEmail' as const)
}

function SalesQuoteButtons({ order, blocked }: { order: SalesOrder; blocked: boolean }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const context = useSalesQuoteRunContext()
  const definitions = useMemo(() => createSalesQuoteActions(t), [t])
  usePublishPageActions(definitions, order, context, access)
  const blockKey = canUpdateSalesOrder(access) ? sendBlockReason(order) : null
  const reason = blockKey ? t(blockKey) : null

  const disabled = context.pending || blocked
  const definition = (id: string) => definitions.find((action) => action.id === id)!
  const button = (id: string, variant: 'default' | 'outline') => (
    <RegistryActionButton
      action={definition(id)}
      record={order}
      runContext={context}
      access={access}
      variant={variant}
      size="lg"
      className="gap-2 max-sm:min-h-11"
      disabled={disabled}
    />
  )

  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        {button(ENTITY_ACTION_IDS.salesQuotePdf, 'outline')}
        <SalesOrderMoreMenu
          entries={[ENTITY_ACTION_IDS.salesQuoteSend, ENTITY_ACTION_IDS.salesQuoteReject].flatMap((id) =>
            menuEntry(definition(id), order, context, access, {
              disabled,
              describedBy: id === ENTITY_ACTION_IDS.salesQuoteSend ? disabledReasonDescribedBy('sales-quote-send-reason', reason) : undefined,
            }),
          )}
        />
        {button(ENTITY_ACTION_IDS.salesQuoteConvert, 'default')}
      </div>
      <DisabledReason id="sales-quote-send-reason" reason={reason} />
    </div>
  )
}

/** Header of a parts quote: PDF, "⋯" with mail and rejection, and the conversion as the next step; nothing for an order. */
export function SalesQuoteActions({
  order,
  editorBlocked = false,
}: {
  order: SalesOrder
  /** True while the line editor is saving, failed or invalid: nothing goes out from this state. */
  editorBlocked?: boolean
}) {
  return isSalesQuoteStatus(order.status) ? <SalesQuoteButtons order={order} blocked={editorBlocked} /> : null
}
