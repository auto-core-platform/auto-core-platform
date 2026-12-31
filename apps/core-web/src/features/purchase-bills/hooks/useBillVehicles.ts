import { useLinkableVehiclePurchases, type LinkableVehiclePurchase } from '@/api/linkable-vehicle-purchases'
import type { PurchaseBillFormModel } from '../form-model'
import { useLegalEntityChoice } from '../legal-entity-choice'

const NO_VEHICLES: LinkableVehiclePurchase[] = []

/** AUT-4881: the received cars of the supplier and company of this bill. */
export function useBillVehicles(form: Pick<PurchaseBillFormModel, 'vendorId' | 'initialData'>) {
  const legalEntityChoice = useLegalEntityChoice()
  const invoiceId = form.initialData?.id
  const { data } = useLinkableVehiclePurchases(form.vendorId || undefined, {
    invoiceId,
    legalEntityId: invoiceId ? undefined : legalEntityChoice || undefined,
  })
  return data ?? NO_VEHICLES
}
