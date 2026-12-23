import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useOffsetVendorCreditNote, type VendorCreditNote } from '@/api/vendor-credit-notes'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { parseCreditAmount } from './credit-amount'

const SELECT_CLASS = `${mobileNativeSelectClass} min-h-11 w-full`

type Props = {
    bill: { id: string; open: number }
    /** Open credit notes of the bill's supplier (at least one). */
    notes: VendorCreditNote[]
    onClose: () => void
}

const maxFor = (note: VendorCreditNote, open: number) => Math.min(Number(note.remaining_amount), open)
const asInput = (value: number) => value.toFixed(2).replace('.', ',')

/** "Gutschrift verrechnen": sets part of a supplier credit against this bill. Mounted only while open. */
export function VendorCreditOffsetDialog({ bill, notes, onClose }: Props) {
    const { t } = useTranslation('finance')
    const offset = useOffsetVendorCreditNote()
    const [noteId, setNoteId] = useState(notes[0].id)
    const note = notes.find((entry) => entry.id === noteId) ?? notes[0]
    const max = maxFor(note, bill.open)
    const [amountText, setAmountText] = useState(() => asInput(max))
    const [error, setError] = useState<string | null>(null)
    const amount = parseCreditAmount(amountText)
    const valid = amount !== null && amount <= max
    const reason = valid ? null : t('vendorCredit.offset.max', { amount: formatCurrency(max) })

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (!valid || offset.isPending) return
        setError(null)
        try {
            await offset.mutateAsync({ id: note.id, purchaseInvoiceId: bill.id, amount })
            toast.success(t('vendorCredit.offset.saved'))
            onClose()
        } catch (err) {
            setError(getErrorMessage(err, t('vendorCredit.offset.saveFailed')))
        }
    }

    return (
        <Dialog open onOpenChange={(next) => !next && onClose()}>
            <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{t('vendorCredit.offset.title')}</DialogTitle>
                    <p className="text-sm text-muted-foreground">
                        {t('purchaseBills.payment.open', { amount: formatCurrency(bill.open) })}
                    </p>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                    <div className="space-y-1.5">
                        <Label htmlFor="offset-note">{t('vendorCredit.offset.note')}</Label>
                        <select
                            id="offset-note"
                            className={SELECT_CLASS}
                            value={note.id}
                            onChange={(e) => {
                                const next = notes.find((entry) => entry.id === e.target.value) ?? notes[0]
                                setNoteId(next.id)
                                setAmountText(asInput(maxFor(next, bill.open)))
                            }}
                        >
                            {notes.map((entry) => (
                                <option key={entry.id} value={entry.id}>
                                    {entry.credit_number} · {formatCurrency(Number(entry.remaining_amount))}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="offset-amount" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.offset.amount')}</Label>
                        <Input id="offset-amount" aria-required inputMode="decimal" className="min-h-11" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
                    </div>
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter>
                        <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
                            {t('actions.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            className="min-h-11"
                            disabled={!valid || offset.isPending}
                            aria-busy={offset.isPending}
                            aria-describedby={disabledReasonDescribedBy('offset-save-reason', reason)}
                        >
                            {t('vendorCredit.offset.save')}
                        </Button>
                    </DialogFooter>
                    <DisabledReason id="offset-save-reason" reason={reason} className="text-right" />
                </form>
            </DialogContent>
        </Dialog>
    )
}
