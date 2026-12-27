import { useEffect } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { FormField, FormItem, FormLabel } from '@/components/ui/form'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useCustomer } from '@/api/customers'
import type { CustomerDetailResponse } from '@/pages/customers/customer-detail-model'
import { NO_VEHICLE, vehicleOptionLabel, type SalesOrderForm } from './sales-order-form'

/** "No vehicle" plus one entry per vehicle. */
export function SalesOrderVehicleOptions({ vehicles }: { vehicles: Array<Parameters<typeof vehicleOptionLabel>[0]> }) {
  const { t } = useTranslation('sales')
  return (
    <SelectContent>
      <SelectItem value={NO_VEHICLE}>{t('orders.create.vehicleNone')}</SelectItem>
      {vehicles.map((vehicle) => (
        <SelectItem key={vehicle.id} value={vehicle.id}>
          {vehicleOptionLabel(vehicle)}
        </SelectItem>
      ))}
    </SelectContent>
  )
}

/** Optional vehicle of the chosen customer. A single vehicle is preselected once per customer. */
export function SalesOrderVehicleField({ form }: { form: UseFormReturn<SalesOrderForm> }) {
  const { t } = useTranslation('sales')
  const customerId = form.watch('customer_id')
  const { data: customer } = useCustomer<CustomerDetailResponse>(customerId)
  const vehicles = (customer?.id === customerId ? customer.vehicles : undefined) ?? []
  const onlyVehicleId = vehicles.length === 1 ? vehicles[0].id : null

  useEffect(() => {
    if (onlyVehicleId && !form.getValues('vehicle_id')) {
      form.setValue('vehicle_id', onlyVehicleId, { shouldDirty: true })
    }
  }, [customerId, onlyVehicleId, form])

  if (!customerId || vehicles.length === 0) return null

  return (
    <div>
      <FormField
        control={form.control}
        name="vehicle_id"
        render={({ field }) => (
          <FormItem className="flex flex-col">
            <FormLabel>{t('orders.create.vehicleLabel')}</FormLabel>
            <Select
              value={field.value || NO_VEHICLE}
              onValueChange={(next) => field.onChange(next === NO_VEHICLE ? '' : next)}
            >
              <SelectTrigger aria-label={t('orders.create.vehicleLabel')}>
                <SelectValue />
              </SelectTrigger>
              <SalesOrderVehicleOptions vehicles={vehicles} />
            </Select>
          </FormItem>
        )}
      />
    </div>
  )
}
