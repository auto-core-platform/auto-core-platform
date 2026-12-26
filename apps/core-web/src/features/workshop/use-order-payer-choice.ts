import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetVehiclePayer } from '@/api/vehicles'
import { usePayerProposal } from '@/api/workshop'
import type { IntakeTab } from '@/features/workshop/intake-form'
import { getErrorMessage } from '@/lib/error-utils'
import { buildPayerOptions, hasCarPayer } from './order-payer'

type PayerVehicle = { id: string; customer?: { id: string } | null } | null | undefined

type Choice = { key: string; payerId?: string | null; forFuture: boolean }

/** What the dialog shows: the car's proposal and the pick on top of it. Nothing without a payer on the car. */
function payerSelection(
  query: ReturnType<typeof usePayerProposal>,
  pick: string | null | undefined,
  vehicleId: string,
  customerId: string,
) {
  if (!vehicleId || !customerId || !hasCarPayer(query.data)) {
    return { proposal: null, options: [], selectedId: null, changed: false, payload: {} }
  }
  const { data } = query
  const selectedId = pick !== undefined ? pick : data.proposed_customer_id
  return {
    proposal: data,
    options: buildPayerOptions(data, customerId),
    selectedId,
    changed: selectedId !== data.proposed_customer_id,
    payload: pick !== undefined ? { billToCustomerId: pick } : {},
  }
}

/**
 * The payer of an order about to be created for this car and customer (AUT-4623). Untouched, nothing is sent and
 * the server applies the same rule; a pick is sent with the order, and saved on the car only if the user says so.
 */
export function useOrderPayerChoice(vehicle: PayerVehicle) {
  const vehicleId = vehicle?.id ?? ''
  const customerId = vehicle?.customer?.id ?? ''
  const { t } = useTranslation('workshop')
  const query = usePayerProposal(vehicleId, customerId)
  const setVehiclePayer = useSetVehiclePayer()
  const key = `${vehicleId}:${customerId}`
  const [stored, setStored] = useState<Choice>({ key, forFuture: false })
  // A pick belongs to one car and customer.
  const choice: Choice = stored.key === key ? stored : { key, forFuture: false }

  const view = payerSelection(query, choice.payerId, vehicleId, customerId)
  const { selectedId, changed } = view

  return {
    ...view,
    loadFailed: Boolean(vehicleId && customerId) && query.isError,
    // Only the checkbox sets it, and that is offered to who may change the car.
    forFuture: changed && choice.forFuture,
    select: (payerId: string | null) => setStored({ key, payerId, forFuture: choice.forFuture }),
    setForFuture: (forFuture: boolean) => setStored({ ...choice, forFuture }),
    reset: () => setStored({ key, forFuture: false }),
    /** Call after the order exists. A failure leaves the order as it is and says so. */
    remember: async () => {
      if (!changed || !choice.forFuture) return
      try {
        await setVehiclePayer.mutateAsync({ vehicleId, customerId: selectedId ?? customerId })
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('payer.rememberFailed')))
      }
    },
  }
}

/**
 * Reception: a new car has no stored payer, a taken-over appointment keeps the one it has, and a payer picked after a
 * refusal (AUT-4624) replaces the stored choice.
 */
export function useIntakeOrderPayer(tab: IntakeTab, takesOver: boolean, vehicle: PayerVehicle, replaced: object | null) {
  return useOrderPayerChoice(tab === 'new-vehicle' || takesOver || replaced ? null : vehicle)
}

export type OrderPayerChoiceState = ReturnType<typeof useOrderPayerChoice>
