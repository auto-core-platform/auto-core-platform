import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCustomer } from '@/api/customers'
import { useUpdateSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Label } from '@/components/ui/label'
import { Select, SelectTrigger, SelectValue } from '@/components/ui/select'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import type { CustomerDetailResponse } from '@/pages/customers/customer-detail-model'
import { flushOrderEdits } from './sales-order-edit-flush'
import { NO_VEHICLE } from './sales-order-form'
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

function CustomerChange({ order, change, pending, initialFocus }: { order: SalesOrder; initialFocus: boolean } & Change) {
  const { t } = useTranslation('sales')
  const labelId = useId()

  return (
    <div className="flex min-w-0 flex-col gap-2" data-slot="customer-search">
      <Label id={labelId}>{t('orders.detail.selectCustomer')}</Label>
      <CustomerSearch
        labelledBy={labelId}
        initialFocus={initialFocus}
        pending={pending}
        value={order.customer}
        onChange={(customer) => {
          if (customer && customer.id !== order.customer.id) void change({ customer_id: customer.id })
        }}
      />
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
    <div className="flex min-w-0 flex-col gap-2">
      <Label id={labelId}>{t('orders.create.vehicleLabel')}</Label>
      <Select
        value={order.vehicle?.id ?? NO_VEHICLE}
        disabled={pending}
        onValueChange={(next) => void change({ vehicle_id: next === NO_VEHICLE ? null : next })}
      >
        <SelectTrigger aria-labelledby={labelId} className="min-h-11 w-full md:pointer-fine:h-9 md:pointer-fine:min-h-9">
          <SelectValue />
        </SelectTrigger>
        <SalesOrderVehicleOptions vehicles={vehicles} />
      </Select>
    </div>
  )
}

/** Customer and vehicle of a stored order; each choice is saved at once. */
export function SalesOrderRecipientControls({ order, initialFocus }: { order: SalesOrder; initialFocus: boolean }) {
  const recipient = useRecipientChange(order.id)
  return (
    <>
      <CustomerChange order={order} initialFocus={initialFocus} {...recipient} />
      <VehicleChange order={order} {...recipient} />
    </>
  )
}
