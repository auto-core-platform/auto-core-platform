import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useCustomer } from '@/api/customers'
import { useUpdateSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectTrigger, SelectValue } from '@/components/ui/select'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { createSalesOrderChangeCustomerAction } from '@/features/actions/page-control-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import type { CustomerDetailResponse } from '@/pages/customers/customer-detail-model'
import { flushOrderEdits } from './sales-order-edit-flush'
import { NO_VEHICLE } from './sales-order-form'
import { isSalesOrderEditable } from './SalesOrderLinesEditor'
import { SalesOrderVehicleOptions } from './SalesOrderVehicleField'

type RecipientPatch = { customer_id?: string; vehicle_id?: string | null }

/** Saves a new customer or vehicle, after pending line edits are stored. */
function useRecipientChange(orderId: string) {
  const { t } = useTranslation('sales')
  const update = useUpdateSalesOrder()
  const change = async (data: RecipientPatch) => {
    // A failed line save already says why and stays on screen.
    if (!(await flushOrderEdits(orderId))) return
    try {
      await update.mutateAsync({ id: orderId, data })
    } catch (error: unknown) {
      toast.error(translateSalesApiError(t, error))
    }
  }
  return { change, pending: update.isPending }
}

type Change = ReturnType<typeof useRecipientChange>

function CustomerChange({ order, change, pending }: { order: SalesOrder } & Change) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const labelId = useId()
  const [open, setOpen] = useState(false)
  const action = useMemo(() => createSalesOrderChangeCustomerAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: order.id, enabled: true }), [order.id])
  const run = useStableRun(() => setOpen(true))
  const context = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, context, access)

  if (!open) {
    return (
      <RegistryActionButton
        action={action}
        record={record}
        runContext={context}
        access={access}
        variant="outline"
        className="h-auto min-h-11 max-w-full whitespace-normal md:pointer-fine:min-h-9"
        loading={pending}
        aria-label={t('orders.detail.changeCustomer')}
      />
    )
  }

  return (
    <div className="space-y-2" data-slot="customer-search">
      <Label id={labelId}>{t('orders.detail.selectCustomer')}</Label>
      <CustomerSearch
        labelledBy={labelId}
        initialFocus
        pending={pending}
        value={order.customer}
        onChange={(customer) => {
          setOpen(false)
          if (customer && customer.id !== order.customer.id) void change({ customer_id: customer.id })
        }}
      />
      <Button variant="ghost" className="min-h-11" data-action-exempt="ui-state" onClick={() => setOpen(false)}>
        {t('orders.detail.changeCancel')}
      </Button>
    </div>
  )
}

/** The customer's vehicles, plus the order's one when it is not among them. */
function useVehicleOptions(order: SalesOrder) {
  const { data: customer } = useCustomer<CustomerDetailResponse>(order.customer.id)
  const own = (customer?.id === order.customer.id ? customer.vehicles : undefined) ?? []
  const current = order.vehicle
  return current && !own.some((vehicle) => vehicle.id === current.id) ? [current, ...own] : own
}

function VehicleChange({ order, change, pending }: { order: SalesOrder } & Change) {
  const { t } = useTranslation('sales')
  const labelId = useId()
  const vehicles = useVehicleOptions(order)

  if (vehicles.length === 0) return null

  return (
    <div className="space-y-2">
      <Label id={labelId}>{t('orders.create.vehicleLabel')}</Label>
      <Select
        value={order.vehicle?.id ?? NO_VEHICLE}
        disabled={pending}
        onValueChange={(next) => void change({ vehicle_id: next === NO_VEHICLE ? null : next })}
      >
        <SelectTrigger aria-labelledby={labelId} className="min-h-11 w-full md:pointer-fine:min-h-9">
          <SelectValue />
        </SelectTrigger>
        <SalesOrderVehicleOptions vehicles={vehicles} />
      </Select>
    </div>
  )
}

function RecipientFields({ order }: { order: SalesOrder }) {
  const recipient = useRecipientChange(order.id)
  return (
    <Card data-testid="sales-order-recipient-controls">
      <CardContent className="space-y-1 px-4 py-3">
        <CustomerChange order={order} {...recipient} />
        <VehicleChange order={order} {...recipient} />
      </CardContent>
    </Card>
  )
}

/** Customer and vehicle of a stored order stay changeable until it has an invoice. */
export function SalesOrderRecipientControls({ order }: { order: SalesOrder }) {
  const access = useAccess()
  // A walk-in order moves to a named customer with its own button (AUT-3368).
  if (!canUpdateSalesOrder(access) || !isSalesOrderEditable(order) || order.customer.is_walk_in) return null
  return <RecipientFields key={order.id} order={order} />
}
