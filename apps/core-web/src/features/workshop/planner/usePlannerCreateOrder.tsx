import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import { useCreateWorkshopOrder } from '@/api/workshop'
import { PlannerConfirmationOption } from '@/components/workshop/planner/PlannerConfirmationOption'
import {
  plannerConfirmationContact,
  sendPlannerConfirmation,
  toastPlannerConfirmation,
} from '@/features/workshop/planner/planner-confirmation'
import { useOrderPayerChoice } from '@/features/workshop/use-order-payer-choice'
import { usePayerBlock } from '@/features/workshop/use-payer-block'
import { useSecondOrderWarning } from '@/features/workshop/second-order'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'

/**
 * The create mutation of the sheet together with its confirmation option (AUT-2079), payer (AUT-4623) and a refused
 * payer (AUT-4624), so the sheet carries one hook for them. The option is on by default when the picked customer has a
 * confirmed address, until the advisor chooses
 * otherwise. `notifyAfterCreate` sends it for the new order and reports the outcome as a toast.
 */
export function usePlannerCreateOrder(
  vehicle: PlannerSearchVehicle | null,
  scheduledOrderId: string | undefined,
  startAt: string,
  timezone: string,
) {
  const { t } = useTranslation('workshop')
  const createOrder = useCreateWorkshopOrder()
  const secondOrder = useSecondOrderWarning(`${vehicle?.id}|${startAt}`)
  const payer = usePayerBlock(`${vehicle?.id}`, vehicle?.customer?.id)
  // Only a new appointment gets a payer. One picked after a refusal replaces the stored choice.
  const payerChoice = useOrderPayerChoice(scheduledOrderId || payer.otherPayer ? null : vehicle)
  const [choice, setChoice] = useState<boolean | null>(null)
  const contact = plannerConfirmationContact(vehicle)
  const checked = contact.eligible && (choice ?? true)
  const vehicleId = vehicle?.id

  useEffect(() => setChoice(null), [vehicleId])

  async function notifyAfterCreate(orderId: string) {
    if (!checked) return
    toastPlannerConfirmation(await sendPlannerConfirmation(orderId), t)
  }

  /** `entered` is what of the form changes the mail text: reason, type and bring time. */
  const renderOption = (
    entered: Omit<components['schemas']['PreviewAppointmentConfirmationDto'], 'vehicleId' | 'startAt'>,
  ) => (
    <PlannerConfirmationOption
      visible={!scheduledOrderId && !!vehicle}
      contact={contact}
      checked={checked}
      onCheckedChange={setChoice}
      startAt={startAt}
      timezone={timezone}
      mail={vehicle && startAt ? { ...entered, vehicleId: vehicle.id, startAt } : undefined}
    />
  )

  /** True when the refused create has its own notice: the open-order warning or the blocked payer. */
  const captureRefusal = (error: unknown) => secondOrder.capture(error) || payer.capture(error)

  /** Starts a create attempt: an old open-order warning goes, and the payer and confirmation fields are returned. */
  const startAttempt = () => {
    secondOrder.clear()
    return { ...payerChoice.payload, ...payer.payload, ...secondOrder.payload() }
  }
  const reset = () => {
    payerChoice.reset()
    secondOrder.reset()
  }

  return { createOrder, payer, payerChoice, renderOption, chosen: choice !== null, notifyAfterCreate, secondOrder, captureRefusal, startAttempt, reset }
}
