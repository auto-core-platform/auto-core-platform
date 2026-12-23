import { Suspense, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopOrder } from '@/api/workshop'
import type { Invoice } from '@/api/types'
import { Card, CardContent } from '@/components/ui/card'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  canHandOverVehicle,
  createWorkOrderHandoverActions,
} from '@/features/actions/work-order-handover-actions'
import { useInvoiceSite } from './use-invoice-site'

/** Only a paid workshop invoice reads the order; the `workshop` texts load without blanking the invoice page. */
export function InvoiceHandoverCard({ invoice }: { invoice: Invoice }) {
  if (invoice.status !== 'PAID' || !invoice.workshop_order_id) return null
  return (
    <Suspense fallback={null}>
      <PaidInvoiceHandover invoice={invoice} />
    </Suspense>
  )
}

/**
 * Next step of a paid workshop invoice while the car is still here: "Fahrzeug übergeben" opens the order and records
 * the handover there (AUT-3325). Also in Cmd+K of the invoice.
 */
function PaidInvoiceHandover({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  const { isOtherSite } = useInvoiceSite(invoice)
  const readable = !isOtherSite && can(access, 'workshop.order.read')
  const { data: order } = useWorkshopOrder(readable ? (invoice.workshop_order_id ?? '') : '')

  const actions = useMemo(() => createWorkOrderHandoverActions(t), [t])
  const record = useMemo(
    () => ({
      id: invoice.id,
      orderId: order?.id ?? '',
      orderStatus: order?.status ?? '',
      handedOverAt: order?.vehicle_handed_over_at,
    }),
    [invoice.id, order],
  )
  const runContext = useMemo(() => ({ navigate }), [navigate])
  usePublishCurrentRecordActions('invoice', record, actions, runContext, access, order?.order_number ?? '')

  if (!order || !canHandOverVehicle(record) || !actions[0].isAllowed(access)) return null

  return (
    <Card data-testid="invoice-handover-card">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4 max-sm:flex-col max-sm:items-stretch">
        <div className="text-sm">
          <div className="text-muted-foreground">{t('handover.nextStep')}</div>
          <div className="font-medium">{order.order_number}</div>
        </div>
        <RegistryActionButton
          action={actions[0]}
          record={record}
          runContext={runContext}
          access={access}
          variant="default"
          className="min-h-11"
        />
      </CardContent>
    </Card>
  )
}
