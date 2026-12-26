import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { useEnterVehicleBill, type VehicleBillDecision } from '@/api/vehicle-purchase-bills'
import type { VehiclePayableDetail } from '@/api/vehicle-payables'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { amountToText } from '@/lib/amount-input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { billBlockReason, billDifference, toBill, type BillValues } from './vehicle-bill-values'

const REASON_ID = 'vehicle-bill-reason'
const DECISIONS: VehicleBillDecision[] = ['ACCEPTED', 'COMPLAINT']

/** Net and VAT of the received price (the amount while there is no bill): the same bill is then one click. */
function expectedSplit({ amount, included_vat }: VehiclePayableDetail) {
    const vat = Number(included_vat ?? 0)
    return { net: amountToText(Math.round((Number(amount) - vat) * 100) / 100), vat: amountToText(vat) }
}

function BillDifference({ difference, decision, onDecision }: { difference: number; decision: VehicleBillDecision; onDecision: (value: VehicleBillDecision) => void }) {
    const { t } = useTranslation('finance')
    if (difference === 0) return <p role="status" className="text-sm">{t('vehiclePayables.bill.same')}</p>
    return (
        <fieldset className="space-y-1">
            <legend className="text-sm font-medium tabular-nums">
                {t('vehiclePayables.bill.difference', { amount: formatCurrency(difference) })}
            </legend>
            {DECISIONS.map((value) => (
                <label key={value} className="flex min-h-11 items-center gap-2 text-sm">
                    <input type="radio" name="vehicle-bill-decision" className="size-4 shrink-0" checked={decision === value} onChange={() => onDecision(value)} />
                    {t(`vehiclePayables.bill.choose.${value}`)}
                </label>
            ))}
        </fieldset>
    )
}

/** "Rechnung abgleichen" (AUT-4605): the supplier bill of a received car. */
export function VehiclePayableBillForm({ payable, onDone }: { payable: VehiclePayableDetail; onDone: () => void }) {
    const { t } = useTranslation('finance')
    const enter = useEnterVehicleBill(payable.id)
    const today = format(new Date(), 'yyyy-MM-dd')
    const [values, setValues] = useState<BillValues>(() => ({
        invoiceNumber: '',
        invoiceDate: today,
        ...expectedSplit(payable),
        decision: 'ACCEPTED',
        file: null,
    }))
    const set = (patch: Partial<BillValues>) => setValues((previous) => ({ ...previous, ...patch }))
    const difference = billDifference(values, payable.amount)
    const reason = billBlockReason(values, payable.amount)
    const reasonText = reason ? t(`vehiclePayables.bill.reason.${reason}`) : null

    const submit = guardDateSubmit(() => {
        if (reason || !values.file) return
        enter.mutate(toBill(values, values.file), {
            onSuccess: () => {
                toast.success(t('vehiclePayables.bill.saved'))
                onDone()
            },
        })
    })

    return (
        <form onSubmit={submit} className="space-y-3 rounded-lg border p-3" aria-label={t('vehiclePayables.actions.enterBill')}>
            <div className="space-y-1">
                <Label htmlFor="vehicle-bill-number" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.bill.number')}</Label>
                <Input id="vehicle-bill-number" className="min-h-11" maxLength={64} aria-required="true" value={values.invoiceNumber} onChange={(event) => set({ invoiceNumber: event.target.value })} />
            </div>
            <div className="space-y-1">
                <Label htmlFor="vehicle-bill-date" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.bill.date')}</Label>
                <DateField id="vehicle-bill-date" required maxDate={today} value={values.invoiceDate} onChange={(invoiceDate) => set({ invoiceDate })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                    <Label htmlFor="vehicle-bill-net" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.bill.net')}</Label>
                    <MoneyInput id="vehicle-bill-net" className="min-h-11" aria-required="true" value={values.net} onValueChange={(net) => set({ net })} />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="vehicle-bill-vat" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.bill.vat')}</Label>
                    <MoneyInput id="vehicle-bill-vat" className="min-h-11" aria-required="true" value={values.vat} onValueChange={(vat) => set({ vat })} />
                </div>
            </div>
            <div className="space-y-1">
                <Label htmlFor="vehicle-bill-file" className={REQUIRED_LABEL_CLASS}>{t('vehiclePayables.bill.file')}</Label>
                <Input id="vehicle-bill-file" type="file" accept="application/pdf" className="min-h-11" aria-required="true" onChange={(event) => set({ file: event.target.files?.[0] ?? null })} />
            </div>
            {difference !== undefined && <BillDifference difference={difference} decision={values.decision} onDecision={(decision) => set({ decision })} />}
            {enter.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(enter.error)}</p>}
            <Button type="submit" className="min-h-11 w-full" disabled={Boolean(reason) || enter.isPending} aria-describedby={disabledReasonDescribedBy(REASON_ID, reasonText)}>
                {t(difference === 0 ? 'vehiclePayables.bill.confirm' : 'vehiclePayables.form.save')}
            </Button>
            <DisabledReason id={REASON_ID} reason={reasonText} />
        </form>
    )
}
