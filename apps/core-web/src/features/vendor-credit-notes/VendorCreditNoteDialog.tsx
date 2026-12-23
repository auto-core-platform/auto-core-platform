import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { useCreateVendorCreditNote, type VendorCreditTaxCode } from '@/api/vendor-credit-notes'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { TAX_CODES, taxRateOptions } from '@/features/purchase-bills/bill-utils'
import { usePurchaseTaxPolicy } from '@/features/purchase-bills/hooks/usePurchaseTaxPolicy'
import { PURCHASE_DOCUMENT_ACCEPT, validatePurchaseDocumentFile } from '@/features/purchase-bills/document-file'
import { getErrorMessage } from '@/lib/error-utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { parseCreditAmount } from './credit-amount'

const SELECT_CLASS = `${mobileNativeSelectClass} min-h-11 w-full`

type Props = {
    vendorId: string
    /** Set when recorded from a bill. */
    bill?: { id: string; number: string }
    onClose: () => void
}

/** "Gutschrift erfassen": number, date, gross amount, tax and the supplier's document. Mounted only while open. */
export function VendorCreditNoteDialog({ vendorId, bill, onClose }: Props) {
    const { t } = useTranslation('finance')
    const create = useCreateVendorCreditNote()
    const policy = usePurchaseTaxPolicy()
    const [creditNumber, setCreditNumber] = useState('')
    const [creditDate, setCreditDate] = useState(() => format(new Date(), 'yyyy-MM-dd'))
    const [amountText, setAmountText] = useState('')
    const [taxCode, setTaxCode] = useState<VendorCreditTaxCode>('DOMESTIC')
    const [rate, setRate] = useState<number | null>(null)
    const [file, setFile] = useState<File | null>(null)
    const [error, setError] = useState<string | null>(null)

    const domestic = taxCode === 'DOMESTIC'
    const taxRate = domestic ? (rate ?? policy.defaultRate) : 0
    const amount = parseCreditAmount(amountText)
    const fileProblem = file ? validatePurchaseDocumentFile(file) : null
    const complete = creditNumber.trim() !== '' && creditDate !== '' && amount !== null && file !== null && !fileProblem
    const reason = complete ? null : t('vendorCredit.form.incomplete')

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (!complete || create.isPending) return
        setError(null)
        try {
            await create.mutateAsync({
                vendorId,
                purchaseInvoiceId: bill?.id,
                creditNumber: creditNumber.trim(),
                creditDate,
                amount,
                taxRate,
                taxCode,
                file,
            })
            toast.success(t('vendorCredit.form.saved'))
            onClose()
        } catch (err) {
            setError(getErrorMessage(err, t('vendorCredit.form.saveFailed')))
        }
    }

    return (
        <Dialog open onOpenChange={(next) => !next && onClose()}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[425px]" aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{t('vendorCredit.record')}</DialogTitle>
                    {bill && <p className="text-sm text-muted-foreground">{t('vendorCredit.forBill', { number: bill.number })}</p>}
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                    <div className="space-y-1.5">
                        <Label htmlFor="credit-number" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.number')}</Label>
                        <Input id="credit-number" aria-required maxLength={100} className="min-h-11" value={creditNumber} onChange={(e) => setCreditNumber(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="credit-date" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.date')}</Label>
                        <Input id="credit-date" aria-required type="date" className="min-h-11" value={creditDate} onChange={(e) => setCreditDate(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="credit-amount" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.amount')}</Label>
                        <Input id="credit-amount" aria-required inputMode="decimal" className="min-h-11" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="credit-tax-code">{t('vendorCredit.form.taxCode')}</Label>
                        <select id="credit-tax-code" className={SELECT_CLASS} value={taxCode} onChange={(e) => setTaxCode(e.target.value as VendorCreditTaxCode)}>
                            {TAX_CODES.map((code) => (
                                <option key={code} value={code}>{t(`purchaseBills.taxCode.${code}`)}</option>
                            ))}
                        </select>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="credit-tax-rate" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.taxRate')}</Label>
                        <select id="credit-tax-rate" aria-required className={SELECT_CLASS} value={taxRate} disabled={!domestic} onChange={(e) => setRate(Number(e.target.value))}>
                            {taxRateOptions(taxRate, taxCode, policy.allowedRates).map((option) => (
                                <option key={option} value={option}>{option} %</option>
                            ))}
                        </select>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="credit-file" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.document')}</Label>
                        <Input id="credit-file" aria-required type="file" accept={PURCHASE_DOCUMENT_ACCEPT} className="min-h-11" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                        {fileProblem && (
                            <p role="alert" className="text-sm text-destructive">
                                {t(fileProblem === 'tooLarge' ? 'purchaseBills.document.toast.tooLarge' : 'purchaseBills.document.toast.invalidType')}
                            </p>
                        )}
                    </div>
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter>
                        <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
                            {t('actions.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            className="min-h-11"
                            disabled={!complete || create.isPending}
                            aria-busy={create.isPending}
                            aria-describedby={disabledReasonDescribedBy('credit-save-reason', reason)}
                        >
                            {t('vendorCredit.form.save')}
                        </Button>
                    </DialogFooter>
                    <DisabledReason id="credit-save-reason" reason={reason} className="text-right" />
                </form>
            </DialogContent>
        </Dialog>
    )
}
