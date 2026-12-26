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

  const proposal = vehicleId && customerId && hasCarPayer(query.data) ? query.data : null
  const options = proposal ? buildPayerOptions(proposal, customerId) : []
  const picked = proposal && choice.payerId !== undefined ? choice.payerId : undefined
  const selectedId = picked !== undefined ? picked : (proposal?.proposed_customer_id ?? null)
  const changed = proposal !== null && selectedId !== proposal.proposed_customer_id

  return {
    proposal,
    loadFailed: Boolean(vehicleId && customerId) && query.isError,
    options,
    selectedId,
    changed,
    // Only the checkbox sets it, and that is offered to who may change the car.
    forFuture: changed && choice.forFuture,
    select: (payerId: string | null) => setStored({ key, payerId, forFuture: choice.forFuture }),
    setForFuture: (forFuture: boolean) => setStored({ ...choice, forFuture }),
    payload: picked !== undefined ? { billToCustomerId: picked } : {},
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

/** Reception: a new car has no stored payer, and a taken-over appointment keeps the one it has. */
export function useIntakeOrderPayer(tab: IntakeTab, takesOver: boolean, vehicle: PayerVehicle) {
  return useOrderPayerChoice(tab === 'new-vehicle' || takesOver ? null : vehicle)
}

/** Booking: only a new appointment gets a payer; moving an existing order keeps its own. */
export function usePlannerOrderPayer(open: boolean, scheduledOrderId: string | undefined, vehicle: PayerVehicle) {
  return useOrderPayerChoice(open && !scheduledOrderId ? vehicle : null)
}

export type OrderPayerChoiceState = ReturnType<typeof useOrderPayerChoice>
