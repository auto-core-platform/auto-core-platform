import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useSaveVehicleLoan, type VehicleLoanView } from '@/api/vehicle-loans'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { loanBlockReason, loanFormFrom, toLoanInput, type LoanForm } from './vehicle-loan-form'

export function VehicleLoanForm({ purchaseId, view, onSaved }: { purchaseId: string; view: VehicleLoanView; onSaved: () => void }) {
    const { t } = useTranslation('vehicleStock')
    const save = useSaveVehicleLoan(purchaseId)
    const [form, setForm] = useState<LoanForm>(() => loanFormFrom(view))
    const set = (patch: Partial<LoanForm>) => setForm((previous) => ({ ...previous, ...patch }))
    const reason = loanBlockReason(form, view)
    const reasonId = `loan-reason-${purchaseId}`
    const reasonText = reason ? t(`loan.reason.${reason}`) : null

    const submit = guardDateSubmit(() => {
        if (reason) return
        save.mutate(toLoanInput(form), {
            onSuccess: () => {
                toast.success(t('loan.saved'))
                onSaved()
            },
        })
    })

    return (
        <form onSubmit={submit} className="space-y-3" aria-label={t('loan.title')}>
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                    <Label htmlFor={`loan-bank-${purchaseId}`} className={REQUIRED_LABEL_CLASS}>{t('loan.bank')}</Label>
                    <Input id={`loan-bank-${purchaseId}`} className="min-h-11" maxLength={100} aria-required="true" value={form.bank} onChange={(event) => set({ bank: event.target.value })} />
                </div>
                <div className="space-y-1">
                    <Label htmlFor={`loan-contract-${purchaseId}`} className={REQUIRED_LABEL_CLASS}>{t('loan.contractNumber')}</Label>
                    <Input id={`loan-contract-${purchaseId}`} className="min-h-11" maxLength={100} aria-required="true" value={form.contractNumber} onChange={(event) => set({ contractNumber: event.target.value })} />
                </div>
                <div className="space-y-1">
                    <Label htmlFor={`loan-amount-${purchaseId}`}>{t('loan.amount')}</Label>
                    <MoneyInput id={`loan-amount-${purchaseId}`} className="min-h-11" value={form.amount} onValueChange={(amount) => set({ amount })} />
                </div>
                <div className="space-y-1">
                    <Label htmlFor={`loan-valid-${purchaseId}`}>{t('loan.validUntil')}</Label>
                    <DateField id={`loan-valid-${purchaseId}`} value={form.validUntil} onChange={(validUntil) => set({ validUntil })} />
                </div>
            </div>
            {save.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(save.error)}</p>}
            <Button type="submit" className="min-h-11 w-full" disabled={Boolean(reason) || save.isPending} aria-describedby={disabledReasonDescribedBy(reasonId, reasonText)}>
                {t('loan.save')}
            </Button>
            <DisabledReason id={reasonId} reason={reasonText} />
        </form>
    )
}
