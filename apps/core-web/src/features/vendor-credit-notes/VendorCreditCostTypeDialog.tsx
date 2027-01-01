import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetVendorCreditCostType, type VendorCreditNote } from '@/api/vendor-credit-notes'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'
import { VendorCreditCostTypeField } from './VendorCreditCostTypeField'

/** "Kostenart ändern" of a recorded credit note; the server refuses it once exported. Mounted only while open. */
export function VendorCreditCostTypeDialog({ note, onClose }: { note: VendorCreditNote; onClose: () => void }) {
    const { t } = useTranslation('finance')
    const save = useSetVendorCreditCostType()
    const [costType, setCostType] = useState(note.cost_type)
    const [error, setError] = useState<string | null>(null)

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        if (save.isPending) return
        setError(null)
        try {
            await save.mutateAsync({ id: note.id, costType })
            toast.success(t('vendorCredit.costType.saved'))
            onClose()
        } catch (err) {
            setError(getErrorMessage(err, t('vendorCredit.costType.saveFailed')))
        }
    }

    return (
        <Dialog open onOpenChange={(next) => !next && onClose()}>
            <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{t('vendorCredit.costType.change')}</DialogTitle>
                    <p className="text-sm text-muted-foreground">{t('vendorCredit.offsetRow', { number: note.credit_number })}</p>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                    <VendorCreditCostTypeField value={costType} onChange={setCostType} />
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter>
                        <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
                            {t('actions.cancel')}
                        </Button>
                        <Button type="submit" className="min-h-11" disabled={save.isPending} aria-busy={save.isPending}>
                            {t('vendorCredit.form.save')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
