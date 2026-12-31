import { useTranslation } from 'react-i18next'
import type { LinkableVehiclePurchase } from '@/api/linkable-vehicle-purchases'
import { Button } from '@/components/ui/button'
import type { PurchaseBillFormModel } from '../form-model'
import { useBillVehicles } from '../hooks/useBillVehicles'
import type { BillLine } from '../types'
import { linkVehicleUpdates, newVehicleLine, proposalTarget, proposedVehicles, vehicleLabel } from '../vehicle-lines'

function Proposal({ form, purchase }: { form: PurchaseBillFormModel; purchase: LinkableVehiclePurchase }) {
  const { t } = useTranslation('finance')
  const standardRate = form.taxPolicy.defaultRate
  const target = proposalTarget(form.lines, purchase, standardRate)

  const link = (to: BillLine | 'new') => {
    if (to !== 'new') return form.updateLine(to.tempId, linkVehicleUpdates(to, purchase, standardRate), true)
    form.addFreeTextLine(purchase.vehicle, newVehicleLine(purchase, standardRate))
  }

  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 break-words">
        {t('purchaseBills.vehicle.proposal', { vehicle: vehicleLabel(purchase) })}
        {!target && ` ${t('purchaseBills.vehicle.chooseLine')}`}
      </span>
      {target && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-sm:min-h-11"
          // Changes only the lines of the local draft; the autosave stores them.
          data-action-exempt="ui-state"
          onClick={() => link(target)}
        >
          {t('purchaseBills.vehicle.link')}
        </Button>
      )}
    </li>
  )
}

/** AUT-4881: the number of this bill is the one of a received car, but no line names that car. */
export function PurchaseBillVehicleProposal({ form }: { form: PurchaseBillFormModel }) {
  const purchases = useBillVehicles(form)
  const proposals = proposedVehicles(form.vendorInvoiceNumber, form.lines, purchases)
  if (proposals.length === 0) return null
  return (
    <ul role="status" className="space-y-2 rounded-md border border-warning p-3 text-sm" data-testid="vehicle-proposal">
      {proposals.map((purchase) => (
        <Proposal key={purchase.id} form={form} purchase={purchase} />
      ))}
    </ul>
  )
}
