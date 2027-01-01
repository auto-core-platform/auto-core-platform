import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreateVendorCreditNote } from '@/api/vendor-credit-notes'
import { Button } from '@/components/ui/button'
import { reportInvalidDateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { validatePurchaseDocumentFile } from '@/features/purchase-bills/document-file'
import { getErrorMessage } from '@/lib/error-utils'
import { parseCreditAmount } from './credit-amount'
import { useCreditCostType } from './use-credit-cost-type'
import { useCreditDates } from './use-credit-dates'
import { VendorCreditCostTypeField } from './VendorCreditCostTypeField'
import { VendorCreditDateFields } from './VendorCreditDateFields'
import { VendorCreditDocumentField } from './VendorCreditDocumentField'
import { VendorCreditTaxFields } from './VendorCreditTaxFields'
import { useCreditTaxRate, type CreditTax } from './use-credit-tax-rate'

type Props = {
    vendorId: string
    /** Set when recorded from a bill. */
    bill?: { id: string; number: string }
    onClose: () => void
}

/** Why the credit cannot be saved yet, or null. */
function saveBlockedKey(complete: boolean, postingInvalid: boolean) {
    if (!complete) return 'vendorCredit.form.incomplete' as const
    return postingInvalid ? ('postingDate.blocked' as const) : null
}

function costTypeNote(t: TFunction<'finance'>, { picked, several, error }: Pick<ReturnType<typeof useCreditCostType>, 'picked' | 'several' | 'error'>) {
    if (picked !== undefined) return null
    if (error) return t('vendorCredit.costType.proposalFailed')
    return several ? t('vendorCredit.costType.several') : null
}

/** "Gutschrift erfassen": number, date, gross amount, tax and the supplier's document. Mounted only while open. */
export function VendorCreditNoteDialog({ vendorId, bill, onClose }: Props) {
    const { t } = useTranslation('finance')
    const create = useCreateVendorCreditNote()
    const [creditNumber, setCreditNumber] = useState('')
    const dates = useCreditDates(bill?.id)
    const [amountText, setAmountText] = useState('')
    const [tax, setTax] = useState<CreditTax>({ taxCode: 'DOMESTIC', rate: null })
    const [file, setFile] = useState<File | null>(null)
    const [error, setError] = useState<string | null>(null)

    const { taxCode, taxRate, exportTaxRate } = useCreditTaxRate(tax)
    const costType = useCreditCostType(bill?.id, { taxCode, taxRate, exportTaxRate })
    const amount = parseCreditAmount(amountText)
    const blockedKey = saveBlockedKey(
        creditNumber.trim() !== '' && dates.creditDate !== '' && amount !== null && file !== null && !validatePurchaseDocumentFile(file),
        dates.postingInvalid,
    )
    const reason = blockedKey && t(blockedKey)

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (blockedKey || amount === null || file === null || create.isPending || reportInvalidDateField(event.currentTarget as HTMLFormElement)) return
        setError(null)
        try {
            await create.mutateAsync({
                vendorId,
                purchaseInvoiceId: bill?.id,
                creditNumber: creditNumber.trim(),
                creditDate: dates.creditDate,
                postingDate: dates.postingChoice ?? undefined,
                amount,
                taxRate,
                taxCode,
                exportTaxRate,
                costType: costType.picked,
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
                    <VendorCreditDateFields dates={dates} />
                    <div className="space-y-1.5">
                        <Label htmlFor="credit-amount" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.amount')}</Label>
                        <Input id="credit-amount" aria-required inputMode="decimal" className="min-h-11" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
                    </div>
                    <VendorCreditTaxFields value={tax} onChange={setTax} />
                    <VendorCreditCostTypeField
                        value={costType.shown}
                        onChange={costType.setPicked}
                        disabled={costType.isLoading}
                        note={costTypeNote(t, costType)}
                    />
                    <VendorCreditDocumentField file={file} onChange={setFile} />
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter>
                        <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
                            {t('actions.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            className="min-h-11"
                            disabled={blockedKey !== null || create.isPending}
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
