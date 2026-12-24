import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { PURCHASE_DOCUMENT_ACCEPT, validatePurchaseDocumentFile } from '@/features/purchase-bills/document-file'

/** The supplier's document of a credit note, with the reason when the chosen file cannot be used. */
export function VendorCreditDocumentField({ file, onChange }: { file: File | null; onChange: (next: File | null) => void }) {
    const { t } = useTranslation('finance')
    const problem = file ? validatePurchaseDocumentFile(file) : null

    return (
        <div className="space-y-1.5">
            <Label htmlFor="credit-file" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.document')}</Label>
            <Input id="credit-file" aria-required type="file" accept={PURCHASE_DOCUMENT_ACCEPT} className="min-h-11" onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
            {problem && (
                <p role="alert" className="text-sm text-destructive">
                    {t(problem === 'tooLarge' ? 'purchaseBills.document.toast.tooLarge' : 'purchaseBills.document.toast.invalidType')}
                </p>
            )}
        </div>
    )
}
