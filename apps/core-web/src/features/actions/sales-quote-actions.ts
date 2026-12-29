import type { TFunction } from 'i18next'
import { ArrowRight, Ban, FileDown, Mail } from 'lucide-react'

import type { SalesOrder } from '@/api/types'
import { isSalesQuoteStatus } from '@/lib/sales-quote-status'
import { isSalesQuoteExpired } from '@/pages/sales-orders/sales-quote'
import { canReadSalesOrder, canUpdateSalesOrder } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type SalesQuoteActionContext = {
  onPdf: (order: SalesOrder) => void
  onSend: (order: SalesOrder) => void
  onConvert: (order: SalesOrder) => void
  onReject: (order: SalesOrder) => void
}

export type SalesQuoteAction = EntityActionDefinition<SalesOrder, SalesQuoteActionContext>

const isOpenQuote = (order: SalesOrder) => order.status === 'QUOTE'

/** A quote goes to the customer's stored address while it is still valid. */
export function canSendSalesQuote(order: SalesOrder): boolean {
  return isOpenQuote(order) && !isSalesQuoteExpired(order) && Boolean(order.customer.email)
}

/** Why an open quote cannot be mailed. */
function sendBlockReason(order: SalesOrder) {
  if (!isOpenQuote(order) || canSendSalesQuote(order)) return null
  return isSalesQuoteExpired(order) ? ('orders.quote.sendExpired' as const) : ('orders.quote.sendNoEmail' as const)
}

/** PDF, e-mail, convert and reject of a parts quote (AUT-3370). */
export function createSalesQuoteActions(t: TFunction<'sales'>): SalesQuoteAction[] {
  return [
    {
      id: ENTITY_ACTION_IDS.salesQuotePdf,
      kind: 'run',
      label: t('orders.quote.pdf'),
      icon: FileDown,
      isAllowed: canReadSalesOrder,
      isEnabled: (order) => isSalesQuoteStatus(order.status),
      run: (order, { onPdf }) => onPdf(order),
    },
    {
      id: ENTITY_ACTION_IDS.salesQuoteSend,
      kind: 'run',
      label: t('orders.quote.send'),
      icon: Mail,
      isAllowed: canUpdateSalesOrder,
      isEnabled: canSendSalesQuote,
      whenUnavailable: (order) => (isOpenQuote(order) ? 'disable' : 'hide'),
      unavailableReason: (order) => {
        const reason = sendBlockReason(order)
        return reason ? t(reason) : undefined
      },
      confirm: (order) => ({
        title: t('orders.quote.sendTitle'),
        description: t('orders.quote.sendConfirm', { email: order.customer.email }),
        confirmLabel: t('orders.quote.send'),
        cancelLabel: t('shared.cancel'),
      }),
      run: (order, { onSend }) => onSend(order),
    },
    {
      id: ENTITY_ACTION_IDS.salesQuoteConvert,
      kind: 'run',
      label: t('orders.quote.convert'),
      icon: ArrowRight,
      isAllowed: canUpdateSalesOrder,
      isEnabled: isOpenQuote,
      confirm: (order) => ({
        title: t('orders.quote.convertTitle'),
        description: isSalesQuoteExpired(order)
          ? t('orders.quote.convertExpired')
          : t('orders.quote.convertConfirm'),
        confirmLabel: t('orders.quote.convert'),
        cancelLabel: t('shared.cancel'),
      }),
      run: (order, { onConvert }) => onConvert(order),
    },
    {
      id: ENTITY_ACTION_IDS.salesQuoteReject,
      kind: 'run',
      label: t('orders.quote.reject'),
      icon: Ban,
      isAllowed: canUpdateSalesOrder,
      isEnabled: isOpenQuote,
      confirm: {
        title: t('orders.quote.rejectTitle'),
        description: t('orders.quote.rejectConfirm'),
        confirmLabel: t('orders.quote.reject'),
        cancelLabel: t('shared.cancel'),
      },
      run: (order, { onReject }) => onReject(order),
    },
  ]
}
