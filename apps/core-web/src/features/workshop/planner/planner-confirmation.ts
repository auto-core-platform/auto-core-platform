import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import type { WorkshopOrder } from '@/api/types'
import { sendWorkshopAppointmentConfirmation } from '@/api/workshop-appointment-confirmation'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'

export type PlannerConfirmationContact =
  | { eligible: true; email: string }
  | { eligible: false; reason: 'noEmail' | 'emailNotConfirmed' | 'noCustomer' }

/** Whether the picked customer can get the mail: an address that is confirmed for order communication. */
export function plannerConfirmationContact(
  vehicle: { customer?: PlannerSearchVehicle['customer'] | WorkshopOrder['customer'] } | null,
): PlannerConfirmationContact {
  const customer = vehicle?.customer
  if (!customer) return { eligible: false, reason: 'noCustomer' }
  const email = customer.email?.trim() ?? ''
  if (email === '') return { eligible: false, reason: 'noEmail' }
  if (!customer.contact_email_ok) return { eligible: false, reason: 'emailNotConfirmed' }
  return { eligible: true, email }
}

export type PlannerConfirmationOutcome = 'queued' | 'consentBlocked' | 'notSent'

/** Tells the advisor what became of the confirmation. */
export function toastPlannerConfirmation(outcome: PlannerConfirmationOutcome, t: TFunction<'workshop'>) {
  if (outcome === 'queued') toast.success(t('planner.createSheet.confirmation.toastQueued'))
  else if (outcome === 'consentBlocked') toast.warning(t('planner.createSheet.confirmation.toast.consentBlocked'))
  else toast.warning(t('planner.createSheet.confirmation.toast.notSent'))
}

/** Sends the confirmation of a just created order. The order exists already, so a failure only reports an outcome. */
export async function sendPlannerConfirmation(orderId: string): Promise<PlannerConfirmationOutcome> {
  try {
    const result = await sendWorkshopAppointmentConfirmation(orderId)
    if (result.status === 'QUEUED') return 'queued'
    return result.skip_reason === 'CONSENT_BLOCKED' ? 'consentBlocked' : 'notSent'
  } catch {
    return 'notSent'
  }
}
