import { useEffect, useRef, useState } from 'react'
import { useIsMutating } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ADVANCE_STATUS_MUTATION_KEY, useUpdateSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { handOffInvoiceDraft } from '@/pages/sales/useInvoicePendingCreate'

/** True once the sales translations are loaded (they load lazily with the route). */
export function useSalesLocaleReady() {
  const [ready, setReady] = useState(() => i18n.hasResourceBundle(i18n.language, 'sales'))
  useEffect(() => {
    if (ready) return
    void ensureNamespaceLoaded('sales').then(() => setReady(true))
  }, [ready])
  return ready
}

/** Create-invoice and save-notes handlers of the sales order detail page. `busy`: a step of the order is running, so no other one starts. */
export function useSalesOrderActions() {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const updateSalesOrder = useUpdateSalesOrder()
  const handingOff = useRef(false)
  const [handingOffInvoice, setHandingOffInvoice] = useState(false)
  const advancing = useIsMutating({ mutationKey: ADVANCE_STATUS_MUTATION_KEY }) > 0

  const createInvoice = (order: SalesOrder, partial?: boolean) => {
    if (handingOff.current) return
    handingOff.current = true
    setHandingOffInvoice(true)
    handOffInvoiceDraft(order, navigate, partial)
  }

  const saveNotes = async (order: SalesOrder, nextNotes: string) => {
    if (order.status === 'INVOICED') return
    if (nextNotes === (order.notes ?? '')) return

    try {
      await updateSalesOrder.mutateAsync({
        id: order.id,
        data: { notes: nextNotes },
      })
      toast.success(t('orders.detail.notesSaved'))
    } catch (error: unknown) {
      toast.error(translateSalesApiError(t, error, 'errors.generic'))
      throw error
    }
  }

  return { createInvoice, saveNotes, advancing, busy: handingOffInvoice || advancing }
}
