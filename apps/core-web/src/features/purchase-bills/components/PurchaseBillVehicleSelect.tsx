import { useTranslation } from 'react-i18next'
import type { LinkableVehiclePurchase } from '@/api/linkable-vehicle-purchases'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import type { BillLine } from '../types'
import { canNameVehicle, linkVehicleUpdates, UNLINK_VEHICLE, vehicleLabel } from '../vehicle-lines'

interface Props {
  line: BillLine
  /** Cars this line may name. */
  purchases: LinkableVehiclePurchase[]
  standardRate: number
  onChange: (updates: Partial<BillLine>) => void
}

/** AUT-4881: the received car this line bills. Hidden while there is nothing to choose. */
export function PurchaseBillVehicleSelect({ line, purchases, standardRate, onChange }: Props) {
  const { t } = useTranslation('finance')
  const linkedId = line.vehiclePurchaseId
  if (!linkedId && (purchases.length === 0 || !canNameVehicle(line))) return null
  const isListed = purchases.some((purchase) => purchase.id === linkedId)

  const choose = (id: string) => {
    const purchase = purchases.find((entry) => entry.id === id)
    const previous = purchases.find((entry) => entry.id === linkedId)
    onChange(purchase ? linkVehicleUpdates(line, purchase, standardRate, previous) : UNLINK_VEHICLE)
  }

  return (
    <select
      className={`${mobileNativeSelectClass} min-h-11 w-full`}
      aria-label={`${t('purchaseBills.vehicle.label')}: ${line.description}`}
      value={linkedId ?? ''}
      onChange={(event) => choose(event.target.value)}
    >
      <option value="">{t('purchaseBills.vehicle.none')}</option>
      {linkedId && !isListed && <option value={linkedId}>{line.vehicleLabel ?? line.description}</option>}
      {purchases.map((purchase) => (
        <option key={purchase.id} value={purchase.id}>
          {vehicleLabel(purchase)}
        </option>
      ))}
    </select>
  )
}
