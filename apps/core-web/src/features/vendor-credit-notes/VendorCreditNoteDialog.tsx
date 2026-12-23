import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { useCreateVendorCreditNote } from '@/api/vendor-credit-notes'
import { Button } from '@/components/ui/button'
import { DateField, reportInvalidDateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { PURCHASE_DOCUMENT_ACCEPT, validatePurchaseDocumentFile } from '@/features/purchase-bills/document-file'
import { getErrorMessage } from '@/lib/error-utils'
import { parseCreditAmount } from './credit-amount'
import { VendorCreditTaxFields } from './VendorCreditTaxFields'
import { useCreditTaxRate, type CreditTax } from './use-credit-tax-rate'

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
    const [creditNumber, setCreditNumber] = useState('')
    const [creditDate, setCreditDate] = useState(() => format(new Date(), 'yyyy-MM-dd'))
    const [amountText, setAmountText] = useState('')
    const [tax, setTax] = useState<CreditTax>({ taxCode: 'DOMESTIC', rate: null })
    const [file, setFile] = useState<File | null>(null)
    const [error, setError] = useState<string | null>(null)

    const { taxCode, taxRate } = useCreditTaxRate(tax)
    const amount = parseCreditAmount(amountText)
    const fileProblem = file ? validatePurchaseDocumentFile(file) : null
    const complete = creditNumber.trim() !== '' && creditDate !== '' && amount !== null && file !== null && !fileProblem
    const reason = complete ? null : t('vendorCredit.form.incomplete')

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (!complete || create.isPending || reportInvalidDateField(event.currentTarget as HTMLFormElement)) return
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
                    {/* The calendar button is 36px on a mouse screen by default. */}
                    <div className="space-y-1.5 [&_button]:min-h-11 [&_button]:min-w-11">
                        <Label htmlFor="credit-date" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.date')}</Label>
                        <DateField id="credit-date" required className="min-h-11" value={creditDate} onChange={setCreditDate} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="credit-amount" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.amount')}</Label>
                        <Input id="credit-amount" aria-required inputMode="decimal" className="min-h-11" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
                    </div>
                    <VendorCreditTaxFields value={tax} onChange={setTax} />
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
