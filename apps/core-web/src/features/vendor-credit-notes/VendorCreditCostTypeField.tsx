import { useTranslation } from 'react-i18next'
import type { VendorCreditCostType } from '@/api/vendor-credit-notes'
import { Label } from '@/components/ui/label'
import { PURCHASE_COST_TYPES, useCostTypeLabels } from '@/features/purchase-bills/cost-type'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'

type Props = {
    value: VendorCreditCostType
    onChange: (next: VendorCreditCostType) => void
    disabled?: boolean
    /** Shown under the field, e.g. why the proposal needs a look. */
    note?: string | null
}

/** Cost type of a supplier credit note: decides its expense account in the export (AUT-4885). */
export function VendorCreditCostTypeField({ value, onChange, disabled, note }: Props) {
    const { t } = useTranslation('finance')
    const labels = useCostTypeLabels()
    return (
        <div className="space-y-1.5">
            <Label htmlFor="credit-cost-type">{t('purchaseBills.costType.label')}</Label>
            <select
                id="credit-cost-type"
                className={`${mobileNativeSelectClass} min-h-11`}
                value={value ?? ''}
                disabled={disabled}
                aria-describedby={note ? 'credit-cost-type-note' : undefined}
                onChange={(e) => onChange((e.target.value || null) as VendorCreditCostType)}
            >
                <option value="">{t('purchaseBills.costType.none')}</option>
                {PURCHASE_COST_TYPES.map((type) => (
                    <option key={type} value={type}>{labels[type]}</option>
                ))}
            </select>
            {note && <p id="credit-cost-type-note" className="text-sm text-muted-foreground">{note}</p>}
        </div>
    )
}
