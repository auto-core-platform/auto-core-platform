import { useTranslation } from 'react-i18next'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { PURCHASE_COST_TYPES, useCostTypeLabels, type PurchaseCostType } from '../cost-type'
import type { BillLine } from '../types'

interface Props {
  line: BillLine
  /** Shown, and applied by the API, while the line has no choice of its own. */
  supplierDefault: PurchaseCostType | null | undefined
  onChange: (updates: Partial<BillLine>) => void
}

/** Cost type of one bill line (AUT-3274). A line of a purchase order is always parts. */
export function PurchaseBillCostTypeSelect({ line, supplierDefault, onChange }: Props) {
  const { t } = useTranslation('finance')
  const labels = useCostTypeLabels()
  const chosen = line.costType === undefined ? supplierDefault : line.costType
  return (
    <select
      className={`${mobileNativeSelectClass} min-h-11 w-full`}
      aria-label={t('purchaseBills.costType.label')}
      disabled={Boolean(line.purchaseOrderItemId)}
      value={line.purchaseOrderItemId ? 'PARTS' : (chosen ?? '')}
      onChange={(event) => onChange({ costType: (event.target.value || null) as PurchaseCostType | null })}
    >
      <option value="">{t('purchaseBills.costType.none')}</option>
      {PURCHASE_COST_TYPES.map((type) => (
        <option key={type} value={type}>
          {labels[type]}
        </option>
      ))}
    </select>
  )
}
