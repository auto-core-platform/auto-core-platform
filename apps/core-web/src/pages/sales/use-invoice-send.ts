import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { useInvoiceDeliveries } from '@/api/invoice-deliveries'
import type { Invoice } from '@/api/types'
import { invoiceSendAction } from '@/features/actions/invoice-actions'

/** The header's send action: offered for an issued invoice to whoever may send; named "again" after an e-mail. */
export function useInvoiceSend(invoice: Invoice, access: Access) {
  const { t } = useTranslation('sales')
  const [isOpen, setOpen] = useState(false)
  const offered = invoiceSendAction(t, false).isEnabled(invoice) && invoiceSendAction(t, false).isAllowed(access)
  const { data, isLoading } = useInvoiceDeliveries(invoice.id, offered)
  const sentBefore = Boolean(data?.deliveries.some((row) => row.channel === 'EMAIL' && row.state === 'SENT'))
  const open = useCallback(() => setOpen(true), [])
  const close = useCallback(() => setOpen(false), [])
  const action = useMemo(() => invoiceSendAction(t, sentBefore), [t, sentBefore])
  /** Nobody got it yet, neither by e-mail nor by hand; false while that is unknown. */
  const neverSent = data?.deliveries.length === 0
  return { action, offered, isOpen, open, close, neverSent, isLoading }
}
