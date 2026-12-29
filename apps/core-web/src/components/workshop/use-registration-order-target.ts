import { useState } from 'react'
import { useCustomer } from '@/api/customers'
import type { Customer, Vehicle } from '@/api/types'
import { useVehicle } from '@/api/vehicles'
import { useRegistrationIntakeOrder } from '@/api/workshop'
import type { CreateOrderPayload } from './workshop-order-intake-create'

export type RegistrationOrderTarget = { intakeId: string; customerId: string; vehicleId: string }

/**
 * AUT-3910: the Zulassungsschein only supplies customer and vehicle. Once both are confirmed the dialog creates the
 * order with the same data as for any intake, through the intake's endpoint so the upload stays linked to the order.
 */
export function useRegistrationOrderTarget() {
  const [target, setTarget] = useState<RegistrationOrderTarget | null>(null)
  const vehicleQuery = useVehicle<Vehicle>(target?.vehicleId ?? '')
  const customerQuery = useCustomer<Customer>(target?.customerId ?? '')
  const mutation = useRegistrationIntakeOrder()
  const vehicle =
    target && vehicleQuery.data?.id === target.vehicleId && customerQuery.data?.id === target.customerId
      ? { ...vehicleQuery.data, customer: customerQuery.data }
      : null

  const createOrder = async ({ customerId: _customerId, vehicleId: _vehicleId, ...values }: CreateOrderPayload) => {
    if (!target) throw new Error('No confirmed registration document')
    const result = await mutation.mutateAsync({ id: target.intakeId, ...values })
    // AUT-3922: the endpoint returns no order, only whether the ticked §57a task was left out.
    return { id: result.workshopOrderId, order_number: undefined, ...(result.pickerlTaskSkipped && { tasks: [] }) }
  }

  return { setTarget, vehicle, createOrder, pending: mutation.isPending }
}
