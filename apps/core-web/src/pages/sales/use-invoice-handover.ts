import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import type { Invoice } from '@/api/types'
import type { useWorkshopOrder } from '@/api/workshop'
import { useRecordActions } from '@/components/page/page-actions'
import { canHandOverVehicle, createWorkOrderHandoverActions } from '@/features/actions/work-order-handover-actions'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'

/**
 * Next step of a paid workshop invoice while the car is still here: it opens the order and records the handover there
 * (AUT-3325). The `workshop` texts load without blanking the invoice page.
 */
export function useInvoiceHandover(invoice: Invoice, order: ReturnType<typeof useWorkshopOrder>['data']) {
  const applies = invoice.status === 'PAID' && order !== undefined
  const { status } = useLazyNamespaceBundleReady(applies ? ['workshop'] : [])
  const { t } = useTranslation('workshop', { useSuspense: false })
  const navigate = useNavigate()
  const access = useAccess()
  const ready = applies && status === 'ready'
  const definitions = useMemo(() => (ready ? createWorkOrderHandoverActions(t) : []), [ready, t])
  const record = useMemo(
    () => ({ id: invoice.id, orderId: order?.id ?? '', orderStatus: order?.status ?? '', handedOverAt: order?.vehicle_handed_over_at }),
    [invoice.id, order],
  )
  const context = useMemo(() => ({ navigate }), [navigate])
  // Only the main button uses the first one; without it the car is gone and nothing is left to do.
  const steps = useMemo(() => definitions.map((action, index) => ({ place: index === 0 ? ('main' as const) : ('more' as const), action })), [definitions])
  const actions = useRecordActions('invoice', { record, context, steps, name: order?.order_number ?? '' })
  return { actions, offered: ready && canHandOverVehicle(record) && Boolean(definitions[0]?.isAllowed(access)) }
}
