import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateCustomer } from '@/api/customers'
import { useCreateInvoiceDelivery, type CreateInvoiceDelivery } from '@/api/invoice-deliveries'
import type { Invoice } from '@/api/types'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'

/** One key per request, kept until the server answered: a repeat after a lost response never sends twice. */
function useRequestKey() {
  const request = useRef<{ body: string; key: string } | null>(null)
  return {
    keyFor: (body: CreateInvoiceDelivery) => {
      const serialized = JSON.stringify(body)
      if (request.current?.body !== serialized) request.current = { body: serialized, key: generateId() }
      return request.current.key
    },
    forget: () => {
      request.current = null
    },
  }
}

function useSaveCustomerEmail(customerId: string) {
  const { t } = useTranslation('sales')
  const update = useUpdateCustomer()
  return async (email: string) => {
    try {
      await update.mutateAsync({ id: customerId, data: { email } })
    } catch (error) {
      toast.error(getErrorMessage(error, t('invoices.delivery.saveEmailFailed')))
    }
  }
}

export function useInvoiceSendSubmit(invoice: Invoice, onDone: () => void) {
  const { t } = useTranslation('sales')
  const create = useCreateInvoiceDelivery(invoice.id)
  const saveCustomerEmail = useSaveCustomerEmail(invoice.customer_id)
  const { keyFor, forget } = useRequestKey()
  // Covers the address save too: a send button that came back meanwhile would send a second time.
  const [isPending, setIsPending] = useState(false)

  const submit = async (body: CreateInvoiceDelivery, emailToSave: string | null) => {
    setIsPending(true)
    try {
      await create.mutateAsync({ body, idempotencyKey: keyFor(body) })
    } catch (error) {
      // The user has seen that it may have left; sending once more is their decision.
      if (getErrorCode(error) === 'INVOICE_DELIVERY_UNCONFIRMED') forget()
      toast.error(getErrorMessage(error, t('invoices.delivery.sendFailed')))
      setIsPending(false)
      return
    }
    forget()
    toast.success(t(body.channel === 'EMAIL' ? 'invoices.delivery.sent' : 'invoices.delivery.handedOverSaved'))
    if (emailToSave) await saveCustomerEmail(emailToSave)
    onDone()
    setIsPending(false)
  }

  return { submit, isPending }
}
