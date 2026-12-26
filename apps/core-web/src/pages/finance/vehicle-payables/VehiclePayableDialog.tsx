import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { fetchVehicleContract, useUploadVehicleContract, useVehiclePayable, type VehiclePayableDetail } from '@/api/vehicle-payables'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehiclePayableActions } from '@/features/actions/vehicle-payable-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { VehiclePayableFacts } from './VehiclePayableFacts'
import { VehicleBankPaymentForm, VehiclePayableLoan } from './VehiclePayableLoan'
import { VehiclePayablePaymentForm } from './VehiclePayablePaymentForm'
import { VehiclePayablePayments } from './VehiclePayablePayments'

async function openContractFile(id: string) {
    const url = URL.createObjectURL(await fetchVehicleContract(id))
    const link = document.createElement('a')
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener'
    link.click()
    // The new tab needs a moment to read the file before the address is released.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Who can still be paid: the seller their own part, the bank the recorded loan. */
function paymentTargets(payable: VehiclePayableDetail) {
    const loan = payable.open_loan
    return {
        sellerOpen: Number(payable.seller_open_amount) > 0,
        bankPayable: payable.status === 'OPEN' && Boolean(loan?.recorded && loan.amount && !loan.bank_paid_on),
    }
}

function VehiclePayableContent({ payable }: { payable: VehiclePayableDetail }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const upload = useUploadVehicleContract(payable.id)
    const fileInput = useRef<HTMLInputElement>(null)
    const [paying, setPaying] = useState(false)
    const [payingBank, setPayingBank] = useState(false)
    const [cancelTarget, setCancelTarget] = useState<string | null>(null)
    const actions = useMemo(() => createVehiclePayableActions(t), [t])
    const active = payable.payments.filter((payment) => !payment.cancelled)
    const latestPaymentId = active[active.length - 1]?.id ?? null
    const { sellerOpen, bankPayable } = paymentTargets(payable)
    const record = useMemo(
        () => ({ id: payable.id, status: payable.status, hasContract: payable.has_contract, activePaymentCount: active.length, sellerOpen, bankPayable }),
        [payable.id, payable.status, payable.has_contract, active.length, sellerOpen, bankPayable],
    )
    const runContext = useMemo(
        () => ({
            openPayment: () => setPaying(true),
            openBankPayment: () => setPayingBank(true),
            openCancel: () => setCancelTarget(latestPaymentId),
            pickContract: () => fileInput.current?.click(),
            openContract: () => {
                openContractFile(payable.id).catch((error: unknown) => toast.error(getErrorMessage(error)))
            },
        }),
        [payable.id, latestPaymentId],
    )
    const definitions = useMemo(() => Object.values(actions), [actions])
    usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, payable.purchase_number)

    return (
        <div className="space-y-4">
            <VehiclePayableFacts payable={payable} />
            <VehiclePayableLoan loan={payable.open_loan} />
            <div className="flex flex-wrap gap-2">
                {!paying && (
                    <RegistryActionButton action={actions.record} record={record} runContext={runContext} access={access} variant="default" className="min-h-11" />
                )}
                {!payingBank && (
                    <RegistryActionButton action={actions.payBank} record={record} runContext={runContext} access={access} className="min-h-11" />
                )}
                <RegistryActionButton action={actions.openContract} record={record} runContext={runContext} access={access} className="min-h-11" />
                <RegistryActionButton action={actions.uploadContract} record={record} runContext={runContext} access={access} className="min-h-11" loading={upload.isPending} />
                <input
                    ref={fileInput}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    className="sr-only"
                    tabIndex={-1}
                    aria-label={t('vehiclePayables.contractFile')}
                    onChange={(event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) upload.mutate(file, { onSuccess: () => toast.success(t('vehiclePayables.contractSaved')) })
                    }}
                />
            </div>
            {upload.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(upload.error)}</p>}
            {payingBank && bankPayable && payable.open_loan && (
                <VehicleBankPaymentForm payableId={payable.id} loan={payable.open_loan} onDone={() => setPayingBank(false)} />
            )}
            {paying && sellerOpen && (
                <>
                    <VehiclePayablePaymentForm payable={payable} onDone={() => setPaying(false)} />
                    <Button type="button" variant="ghost" className="min-h-11" data-action-exempt="ui-state" onClick={() => setPaying(false)}>
                        {t('vehiclePayables.form.discard')}
                    </Button>
                </>
            )}
            <VehiclePayablePayments payable={payable} canCancel={can(access, 'purchase.invoice.pay')} cancelTarget={cancelTarget} onCancelTarget={setCancelTarget} />
        </div>
    )
}

export function VehiclePayableDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
    const { t } = useTranslation('finance')
    const query = useVehiclePayable(id)
    return (
        <Dialog open={Boolean(id)} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{query.data?.purchase_number ?? t('vehiclePayables.type')}</DialogTitle>
                    {query.data && <p className="break-words text-sm font-medium">{query.data.seller_name}</p>}
                </DialogHeader>
                {query.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(query.error)}</p>}
                {query.data && <VehiclePayableContent key={query.data.id} payable={query.data} />}
            </DialogContent>
        </Dialog>
    )
}
