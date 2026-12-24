import { useTranslation } from 'react-i18next'
import type { VendorCreditTaxCode } from '@/api/vendor-credit-notes'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { TAX_CODES, taxRateOptions } from '@/features/purchase-bills/bill-utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { useCreditTaxRate, type CreditTax } from './use-credit-tax-rate'

/** Tax code and VAT rate of a supplier credit note. */
export function VendorCreditTaxFields({ value, onChange }: { value: CreditTax; onChange: (next: CreditTax) => void }) {
    const { t } = useTranslation('finance')
    const { taxCode, taxRate, exportTaxRate, domestic, allowedRates } = useCreditTaxRate(value)

    return (
        <>
            <div className="space-y-1.5">
                <Label htmlFor="credit-tax-code">{t('vendorCredit.form.taxCode')}</Label>
                <select id="credit-tax-code" className={`${mobileNativeSelectClass} min-h-11`} value={taxCode} onChange={(e) => onChange({ ...value, taxCode: e.target.value as VendorCreditTaxCode })}>
                    {TAX_CODES.map((code) => (
                        <option key={code} value={code}>{t(`purchaseBills.taxCode.${code}`)}</option>
                    ))}
                </select>
            </div>
            <div className="space-y-1.5">
                <Label htmlFor="credit-tax-rate" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.taxRate')}</Label>
                <select id="credit-tax-rate" aria-required className={`${mobileNativeSelectClass} min-h-11`} value={taxRate} disabled={!domestic} onChange={(e) => onChange({ ...value, rate: Number(e.target.value) })}>
                    {taxRateOptions(taxRate, taxCode, allowedRates).map((option) => (
                        <option key={option} value={option}>{option} %</option>
                    ))}
                </select>
            </div>
            {exportTaxRate !== undefined && (
                <div className="space-y-1.5">
                    <Label htmlFor="credit-export-rate">{t('columns.exportTaxRate')}</Label>
                    <select id="credit-export-rate" className={`${mobileNativeSelectClass} min-h-11`} value={exportTaxRate} onChange={(e) => onChange({ ...value, exportRate: Number(e.target.value) as 19 | 7 })}>
                        {[19, 7].map((option) => (
                            <option key={option} value={option}>{option} %</option>
                        ))}
                    </select>
                </div>
            )}
        </>
    )
}
