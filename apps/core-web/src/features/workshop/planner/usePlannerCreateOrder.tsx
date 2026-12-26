import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreateWorkshopOrder } from '@/api/workshop'
import { PlannerConfirmationOption } from '@/components/workshop/planner/PlannerConfirmationOption'
import {
  plannerConfirmationContact,
  sendPlannerConfirmation,
} from '@/features/workshop/planner/planner-confirmation'
import { useOrderPayerChoice } from '@/features/workshop/use-order-payer-choice'
import { usePayerBlock } from '@/features/workshop/use-payer-block'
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
    const outcome = await sendPlannerConfirmation(orderId)
    if (outcome === 'queued') toast.success(t('planner.createSheet.confirmation.toastQueued'))
    else if (outcome === 'consentBlocked') toast.warning(t('planner.createSheet.confirmation.toast.consentBlocked'))
    else toast.warning(t('planner.createSheet.confirmation.toast.notSent'))
  }

  const option = (
    <PlannerConfirmationOption
      visible={!scheduledOrderId && !!vehicle}
      contact={contact}
      checked={checked}
      onCheckedChange={setChoice}
      startAt={startAt}
      timezone={timezone}
    />
  )

  return { createOrder, payer, payerChoice, option, notifyAfterCreate }
}
